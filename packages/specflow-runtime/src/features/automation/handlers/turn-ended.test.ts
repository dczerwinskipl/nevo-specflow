import { expect, it, vi } from 'vitest';

import { createEventBus, type EventFailure } from '../../../events';
import type { RequestAuthorization } from '../../auth';
import type { SessionEvents } from '../../sessions';
import { createAutomationLoop } from '../loop';
import { files, noDecisions, Refusal, untilCleanup, world } from '../world.test-support';
import { handleSessionEvents } from './index';

const FIRST = 'spec-1';
const SECOND = 'spec-2';

/** Two Specifications whose agents share one place, and the events of their Turns. */
function setup() {
  const worlds = {
    [FIRST]: world(['one', 'two'], FIRST),
    [SECOND]: world(['only'], SECOND),
  };
  const all = Object.values(worlds);
  const worldOf = (specId: string) => worlds[specId as keyof typeof worlds];
  const working = () => all.some(({ attempts }) => attempts.at(-1)?.turn === 'working');
  const order: string[] = [];
  const failures: EventFailure[] = [];
  const events = createEventBus<SessionEvents>({ onFailure: (failure) => failures.push(failure) });
  const loop = untilCleanup(
    createAutomationLoop({
      store: files(),
      views: (specId) => {
        order.push(specId);

        return Promise.resolve(worldOf(specId).view());
      },
      agents: {
        check: (subject, authz) => worldOf(subject.specId).agents.check(subject, authz),
        startAgentStepExecution(request) {
          if (working()) {
            throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', {
              kind: 'unavailable',
              reason: 'agent-limit',
            });
          }

          return worldOf(request.subject.specId).agents.startAgentStepExecution(request);
        },
        turnAdmitted: () => Promise.resolve(),
        turnActivity: (subject, options) =>
          worldOf(subject.specId).agents.turnActivity(subject, options),
        startedBy: async (attemptId, requestId) =>
          (await Promise.all(all.map(({ agents }) => agents.startedBy(attemptId, requestId)))).some(
            Boolean,
          ),
        refusal: (error) => all[0]!.agents.refusal(error),
      },
      decisions: noDecisions,
      changesDigest: () => Promise.resolve('some'),
      gitOperation: () => Promise.resolve(undefined),
      authorizePrincipal: () => ({ can: () => true }) as unknown as RequestAuthorization,
      onFailure: (_specId, error) => failures.push({ type: 'look', handler: '', error }),
    }),
  );

  return {
    events,
    failures,
    loop,
    order,
    first: worlds[FIRST],
    second: worlds[SECOND],
    switchOn: async (specId: string) => {
      await loop.set(specId, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
      await loop.look(specId);
    },
    turnEnded: (specId?: string) =>
      events.emit('session.turn-ended', {
        sessionId: 's',
        turnId: 't',
        ...(specId !== undefined ? { specId } : {}),
        outcome: 'completed',
      }),
  };
}

const steps = (of: ReturnType<typeof world>) => of.attempts.map((entry) => entry.step);

it('starts the next step of the Specification first, then what waits for its place', async () => {
  const f = setup();
  handleSessionEvents(f.events, () => f.loop);
  await f.switchOn(FIRST);
  await f.switchOn(SECOND);
  expect(steps(f.first)).toEqual(['one']);
  expect(steps(f.second)).toEqual([]);
  expect((await files().read(SECOND))?.standing).toMatchObject({ cause: 'agent-limit' });

  // Both want the free place: the Specification whose Turn ended goes on.
  f.first.finish();
  f.order.length = 0;
  f.turnEnded(FIRST);
  await vi.waitFor(() => expect(f.order).toContain(SECOND));
  expect(steps(f.first)).toEqual(['one', 'two']);
  expect(f.order.lastIndexOf(FIRST)).toBeLessThan(f.order.indexOf(SECOND));
  await f.loop.look(SECOND);
  expect(steps(f.second)).toEqual([]);

  // Nothing more of the first one: the place goes to the other.
  f.first.finish();
  f.turnEnded(FIRST);
  await vi.waitFor(() => expect(steps(f.second)).toEqual(['only']));
  expect((await files().read(FIRST))?.state).toBe('off');
  expect(f.failures).toEqual([]);
});

it('looks at every Specification after a Turn that belongs to none', async () => {
  const f = setup();
  handleSessionEvents(f.events, () => f.loop);
  await f.switchOn(FIRST);
  f.first.finish();
  f.turnEnded();
  await vi.waitFor(() => expect(steps(f.first)).toEqual(['one', 'two']));
});

it('starts nothing where automation is off or paused, before it runs here, and after it left', async () => {
  const f = setup();
  let runs = false;
  const unsubscribe = handleSessionEvents(f.events, () => (runs ? f.loop : undefined));
  await f.loop.set(SECOND, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
  f.turnEnded(SECOND);
  await settled();
  expect(f.order.splice(0)).toEqual([SECOND]);
  expect(steps(f.second)).toEqual([]);

  runs = true;
  await f.loop.set(SECOND, { state: 'paused', tasks: ['a'], expectedRevision: 1 }, 'someone');
  f.turnEnded(FIRST);
  f.turnEnded(SECOND);
  await settled();
  expect([...steps(f.first), ...steps(f.second)]).toEqual([]);
  expect(f.order).not.toContain(FIRST);
  expect(await files().read(FIRST)).toBeUndefined();

  await f.loop.set(SECOND, { state: 'on', tasks: ['a'], expectedRevision: 2 }, 'someone');
  unsubscribe();
  f.turnEnded(SECOND);
  await settled();
  expect(steps(f.second)).toEqual([]);
  expect(f.failures).toEqual([]);
});
