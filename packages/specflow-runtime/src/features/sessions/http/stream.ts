import type { FastifyInstance, FastifyRequest, FastifyReply, RawServerBase } from 'fastify';
import { once } from 'node:events';
import { SessionLimits } from '@nevo/specflow-contracts/sessions';
import type { SessionCoordinator } from '../lifecycle/coordinator';
import type { EventBatch } from '../persistence/protocol';
import { SessionError } from '../errors';
import { createStreamWakeup } from './wakeup';
import { authorizeSession, authorizedIdentity } from './authorization';
import { effectiveEvent } from './projection';
import type { AgentTurnAdmission } from '../effects/engine';
import type { AgentStepOf, StepAttemptsOf } from './agent-step';
import { telemetryAccess } from './telemetry';

/**
 * A subscriber further behind than this many events takes one fresh snapshot (`resync-required`)
 * instead of the replay: the client applies and renders every replayed event, so a long backlog
 * (a Turn's streamed text and Work after the stream was away) would build up slowly. An open
 * stream that falls this far behind resyncs too; the new snapshot starts at the latest event, so it
 * cannot loop.
 */
export const replayEventLimit = 200;

export function createSessionStreams<RawServer extends RawServerBase>(
  app: FastifyInstance<RawServer>,
) {
  const streams = new Set<AbortController>();
  const perActor = new Map<string, number>();
  app.addHook('preClose', (done) => {
    for (const controller of streams) {
      controller.abort();
    }

    done();
  });

  /**
   * Admits one stream within the caps (32 open, 8 per principal); `undefined` when over them.
   * The controller aborts at server shutdown; `release` frees the slot exactly once.
   */
  function admit(principal: string) {
    if (streams.size >= 32 || (perActor.get(principal) ?? 0) >= 8) {
      return undefined;
    }

    const controller = new AbortController();
    streams.add(controller);
    perActor.set(principal, (perActor.get(principal) ?? 0) + 1);
    let released = false;

    return {
      controller,
      release() {
        if (released) {
          return;
        }

        released = true;
        streams.delete(controller);
        const left = (perActor.get(principal) ?? 1) - 1;
        if (left) {
          perActor.set(principal, left);
        } else {
          perActor.delete(principal);
        }
      },
    };
  }

  return {
    admit,
    async open(
      request: FastifyRequest,
      reply: FastifyReply,
      coordinator: SessionCoordinator,
      sid: string,
      principal: string,
      suppliedAfter?: string,
      agentStepOf?: AgentStepOf,
      attemptMessaging?: AgentTurnAdmission['attemptMessaging'],
      stepAttemptsOf?: StepAttemptsOf,
    ) {
      const header = request.headers['last-event-id'];
      if (
        Array.isArray(header) ||
        (suppliedAfter !== undefined && header !== undefined && suppliedAfter !== header)
      ) {
        throw new SessionError('SESSION_CURSOR_INVALID', 'Conflicting replay cursors.');
      }

      const supplied = suppliedAfter ?? header;
      const initial = await coordinator.store.call<EventBatch>({
        op: 'events',
        sessionId: sid,
        after: 0,
      });
      let after = supplied === undefined ? initial.latest : Number(supplied);
      if (!Number.isSafeInteger(after) || after < 0 || after > initial.latest) {
        throw new SessionError('SESSION_CURSOR_INVALID', 'Invalid replay sequence.');
      }

      // Immutable for the Session's life: the home Specification never changes.
      const identity = authorizedIdentity(request, sid);
      let agentStep: ReturnType<AgentStepOf> | undefined;
      /**
       * The Session's open agent attempt, read again whenever a Turn or the Session changes (it may
       * open or end) and at most every 2 s otherwise (its waiting messages change without an event).
       */
      let agentAttempt: ReturnType<NonNullable<typeof attemptMessaging>> | undefined;
      let agentAttemptReadAt = 0;
      /** The Session's step attempts: an attempt ends with a Turn or the Session's change. */
      let stepAttempts: ReturnType<StepAttemptsOf> | undefined;
      let stepAttemptsReadAt = 0;
      const initialAccess = telemetryAccess(request, identity).accessRevision;
      const admission = admit(principal);
      if (!admission) {
        return reply.code(429).header('Retry-After', '5').send({ error: 'rate_limited' });
      }

      const { controller } = admission;
      const unwatchTelemetry = coordinator.telemetry.watch(sid);
      const wakeup = createStreamWakeup((listener) => coordinator.store.subscribe(sid, listener));
      const raw = reply.raw;
      reply.hijack();
      const disconnected = () => controller.abort();
      raw.on('close', disconnected);
      raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      raw.write(': connected\n\n');
      let heartbeat = Date.now();
      let observed = -1;
      let draining = true;
      try {
        while (!controller.signal.aborted) {
          request.authz = request.authz.refresh();
          await authorizeSession(request, coordinator, sid);
          if (telemetryAccess(request, identity).accessRevision !== initialAccess) {
            break;
          }

          if (Date.now() - heartbeat >= 15000) {
            raw.write(': heartbeat\n\n');
            heartbeat = Date.now();
          }

          const current = wakeup.revision();
          if (!draining && observed === current) {
            await wakeup.wait(observed, controller.signal, 1000);
            continue;
          }

          observed = current;
          const batch = await coordinator.store.call<EventBatch>({
            op: 'events',
            sessionId: sid,
            after,
          });
          if (
            batch.expired ||
            batch.latest - after > replayEventLimit ||
            raw.writableLength > SessionLimits.subscriberBytes
          ) {
            raw.write('event: resync-required\ndata: {}\n\n');
            break;
          }

          for (const event of batch.events) {
            if (event.eventSeq !== after + 1) {
              raw.write('event: resync-required\ndata: {}\n\n');
              controller.abort();
              break;
            }

            const change = effectiveEvent(event, request, coordinator.provider, identity);
            const projected =
              'projection' in change.changes ? change.changes.projection : undefined;
            if (projected && agentStepOf) {
              // Read once per stream: the attempt a Session was made for does not change.
              agentStep ??= agentStepOf(request, identity);
              const origin = await agentStep;
              if (origin) {
                projected.session.agentStep = origin;
                if (stepAttemptsOf) {
                  if (
                    stepAttempts === undefined ||
                    event.kind === 'turn' ||
                    event.kind === 'session' ||
                    Date.now() - stepAttemptsReadAt > 2000
                  ) {
                    stepAttemptsReadAt = Date.now();
                    stepAttempts = stepAttemptsOf(request, identity);
                  }

                  const attempts = await stepAttempts;
                  if (attempts) {
                    projected.session.stepAttempts = attempts;
                  }
                }
              }
            }

            if (projected && attemptMessaging && identity.specId !== undefined) {
              if (
                agentAttempt === undefined ||
                event.kind === 'turn' ||
                event.kind === 'session' ||
                Date.now() - agentAttemptReadAt > 2000
              ) {
                agentAttemptReadAt = Date.now();
                agentAttempt = attemptMessaging(identity.specId, identity.sessionId).catch(
                  () => undefined,
                );
              }

              const attempt = await agentAttempt;
              if (attempt) {
                projected.session.agentAttempt = attempt;
              }
            }

            const frame =
              'id: ' +
              event.eventSeq +
              '\nevent: session-change\ndata: ' +
              JSON.stringify(change) +
              '\n\n';
            if (!raw.write(frame)) {
              await once(raw, 'drain', { signal: controller.signal });
            }

            after = event.eventSeq;
          }

          draining = batch.events.length > 0;
          if (!draining) {
            await wakeup.wait(observed, controller.signal, 1000);
          }
        }
      } catch {
        /* Auth revocation, disconnect and shutdown close the stream without more data. */
      } finally {
        unwatchTelemetry();
        wakeup.close();
        admission.release();
        raw.off('close', disconnected);
        if (!raw.writableEnded) {
          raw.end();
        }
      }
    },
  };
}

export type SessionStreams = ReturnType<typeof createSessionStreams>;
