import { currentClientRead } from '@nevo/specflow-engine';

export interface RuntimeRequestLogSource {
  readonly method: string;
  readonly url: string;
  readonly ip: string;
  readonly socket: { readonly remotePort?: number };
}

export interface RuntimeRequestLog extends Record<string, unknown> {
  readonly method: string;
  readonly path: string;
  readonly remoteAddress: string;
  readonly remotePort?: number;
}

export function serializeRuntimeRequest(request: RuntimeRequestLogSource): RuntimeRequestLog {
  const remotePort = request.socket.remotePort;

  return {
    method: request.method,
    path: sanitizeRequestUrl(request.url),
    remoteAddress: request.ip,
    ...(typeof remotePort === 'number' ? { remotePort } : {}),
  };
}

export function sanitizeRequestUrl(url: string): string {
  const query = url.indexOf('?');
  const fragment = url.indexOf('#');
  const end = [query, fragment]
    .filter((index) => index >= 0)
    .reduce((smallest, index) => Math.min(smallest, index), url.length);

  return url.slice(0, end);
}

/**
 * Writes a line, unless it is about a failure of a read whose client left: that read fails because it
 * was stopped, and nobody gets its answer.
 */
export function writeUnlessAbandoned<Line extends unknown[]>(
  this: unknown,
  line: Line,
  write: (...line: Line) => void,
): void {
  const [first] = line;
  const hasError = typeof first === 'object' && first !== null && 'err' in first;
  if (!hasError || currentClientRead()?.left !== true) {
    write.apply(this, line);
  }
}
