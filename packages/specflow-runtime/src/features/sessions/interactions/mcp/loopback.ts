import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { McpQuestionTransportLimits } from './limits';

const { concurrentRequests, receiveMs, setupMs } = McpQuestionTransportLimits;

export function denyRequest(response: ServerResponse, status: number) {
  response.writeHead(status, { connection: 'close', 'cache-control': 'no-store' });
  response.end();
}

/**
 * The private HTTP listener of one invocation: on the loopback interface only, with a credential of
 * its own, for exactly the named paths and for JSON objects up to the size each path takes. What a
 * request means is its owner's part.
 */
export function createLoopbackListener(options: {
  /** Each path with the largest body it takes. */
  paths: Readonly<Record<string, number>>;
  handle(
    path: string,
    envelope: Record<string, unknown>,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void>;
  onError: (error: unknown) => void;
}) {
  const paths = new Map(Object.entries(options.paths));
  const token = randomBytes(32).toString('base64url');
  const authorization = Buffer.from('Bearer ' + token);
  let closed = false;
  let inFlight = 0;
  let host = '';
  const server = createServer((request, response) => {
    void receive(request, response).catch((error: unknown) => {
      options.onError(error);
      if (!response.headersSent) {
        response.writeHead(500);
      }

      response.end();
    });
  });
  server.maxConnections = concurrentRequests * 2;
  server.headersTimeout = receiveMs;
  server.requestTimeout = receiveMs;
  server.keepAliveTimeout = 1000;
  server.on('error', options.onError);

  async function receive(request: IncomingMessage, response: ServerResponse) {
    response.setHeader('cache-control', 'no-store');
    const path = request.url ?? '';
    const maxBytes = paths.get(path);
    const credential = Buffer.from(request.headers.authorization ?? '');
    if (
      closed ||
      maxBytes === undefined ||
      request.headers.host !== host ||
      request.headers.origin !== undefined ||
      credential.length !== authorization.length ||
      !timingSafeEqual(credential, authorization)
    ) {
      denyRequest(response, 403);

      return;
    }

    if (inFlight >= concurrentRequests) {
      denyRequest(response, 429);

      return;
    }

    if (request.method !== 'POST') {
      denyRequest(response, 405);

      return;
    }

    inFlight++;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        inFlight--;
      }
    };

    response.once('close', release);
    response.once('finish', release);
    const body = await readBody(request, response, maxBytes);
    if (!body || closed) {
      return;
    }

    let envelope: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error();
      }

      envelope = value as Record<string, unknown>;
    } catch {
      denyRequest(response, 400);

      return;
    }

    await options.handle(path, envelope, request, response);
  }

  return {
    /** The credential alone; `endpoint` has the whole header. */
    token,
    get endpoint() {
      return { baseUrl: 'http://' + host, authorization: authorization.toString() };
    },
    async listen(): Promise<void> {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Interaction listener startup timed out.')),
          setupMs,
        );
        server.listen(0, '127.0.0.1', () => {
          clearTimeout(timer);
          resolve();
        });
        server.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Interaction listener unavailable.');
      }

      host = '127.0.0.1:' + address.port;
    },
    /** Refuses everything at once and drops the open connections. */
    close(): Promise<void> {
      closed = true;
      server.closeAllConnections();

      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** The whole body, or nothing once the request was refused or gave up. */
function readBody(
  request: IncomingMessage,
  response: ServerResponse,
  maxBytes: number,
): Promise<Buffer | undefined> {
  return new Promise((resolve) => {
    let bytes = 0;
    const chunks: Buffer[] = [];
    let finished = false;
    const timer = setTimeout(() => finish(undefined, 408), receiveMs);
    function finish(value?: Buffer, status?: number) {
      if (finished) {
        return;
      }

      finished = true;
      clearTimeout(timer);
      if (status) {
        denyRequest(response, status);
        request.resume();
      }

      resolve(value);
    }

    request.on('data', (chunk: Buffer) => {
      if (finished) {
        return;
      }

      bytes += chunk.length;
      if (bytes > maxBytes) {
        finish(undefined, 413);
      } else {
        chunks.push(chunk);
      }
    });
    request.once('end', () => finish(Buffer.concat(chunks)));
    request.once('error', () => finish(undefined, 400));
    request.once('aborted', () => finish(undefined));
  });
}
