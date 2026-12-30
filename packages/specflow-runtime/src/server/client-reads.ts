import { ClientRead, runClientRead } from '@nevo/specflow-engine';
import type { FastifyInstance, RawServerBase } from 'fastify';

import { createSlowReadLog, type FollowedRead, type SlowReadLimits } from './slow-read-log';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set for a read ({@link registerClientReads}). */
    followedRead?: FollowedRead;
  }
  interface FastifyContextConfig {
    /** A route that only reads, and is a POST because its request does not fit a URL. */
    clientRead?: true;
  }
}

/**
 * A read ends with its client: when its connection (with HTTP/2 its stream) closes before the answer,
 * its Git reads end and no other one starts (`runClientRead`). Reads are every GET and the routes with
 * `config.clientRead`; any other request is an operation and goes on without its client. MUST be
 * registered before the routes.
 */
export function registerClientReads<RawServer extends RawServerBase>(
  app: FastifyInstance<RawServer>,
  limits?: Partial<SlowReadLimits>,
): void {
  const log = createSlowReadLog((entry) => app.log.warn(entry, 'Slow request'), limits);
  app.decorateRequest('followedRead');
  app.addHook('onRequest', (request, reply, done) => {
    const { method } = request;
    const { url, config } = request.routeOptions;
    if (method !== 'GET' && config.clientRead !== true) {
      done();

      return;
    }

    const read = new ClientRead();
    const { raw } = reply;
    const followed = log.follow({ method, url }, read, () => raw.headersSent);
    request.followedRead = followed;
    raw.once('close', () => {
      // `end` was called: the answer is complete, whatever the client does with it.
      if (!raw.writableEnded) {
        read.leave();
      }

      followed.closed();
    });
    runClientRead(read, done);
  });
  app.addHook('onSend', (request, _reply, payload, done) => {
    request.followedRead?.answered();
    done(null, payload);
  });
}
