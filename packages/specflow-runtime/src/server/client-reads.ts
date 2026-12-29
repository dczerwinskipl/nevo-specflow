import { ClientRead, runClientRead } from '@nevo/specflow-engine';
import type { FastifyInstance, RawServerBase } from 'fastify';

import { createSlowReadLog, type FollowedRead, type SlowReadLimits } from './slow-read-log';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set for a GET. */
    followedRead?: FollowedRead;
  }
}

/**
 * A GET ends with its client: when its connection (with HTTP/2 its stream) closes before the answer,
 * its Git reads end and no other one starts (`runClientRead`). Every other method is an operation and
 * goes on without its client. MUST be registered before the routes.
 */
export function registerClientReads<RawServer extends RawServerBase>(
  app: FastifyInstance<RawServer>,
  limits?: Partial<SlowReadLimits>,
): void {
  const log = createSlowReadLog((entry) => app.log.warn(entry, 'Slow request'), limits);
  app.decorateRequest('followedRead');
  app.addHook('onRequest', (request, reply, done) => {
    if (request.method !== 'GET') {
      done();

      return;
    }

    const read = new ClientRead();
    const { raw } = reply;
    const followed = log.follow(request.routeOptions.url, read, () => raw.headersSent);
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
