import type { SetAutomationRequest } from '@nevo/specflow-contracts/automation';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';

import type { RequestAuthorization } from '../auth';
import { createHoldTimer } from '../hold-timer';
import { specScope } from '../specs';
import { setAutomation } from './choice';
import type { AutomationLoopDependencies } from './dependencies';
import { createLook, type Seen } from './look';
import { createAutomationRecord } from './record';
import { createStandings } from './standing';
import { createStarter } from './starter';
import { DAMAGED, type StoredAutomation } from './store';

export interface AutomationLoop {
  /**
   * Looks at the Specification and makes the next start, if there is one. One look at a time: a call
   * during a look makes it look once more. It never rejects.
   */
  look(specId: string): Promise<void>;
  /** `look` at every Specification with automation: the places for agents are shared. */
  lookAtAll(options?: { readonly except?: string }): Promise<void>;
  /** The owner's change. The caller looks afterwards. */
  set(specId: string, request: SetAutomationRequest, principal: string): Promise<StoredAutomation>;
  /** A start is being made now: until it is taken back, fails or its agent works. */
  starting(specId: string): boolean;
  /** The Runtime is shutting down: no further look and start. */
  stop(): void;
}

/** Failed looks in a row before the owner is told. */
const FAILED_LOOKS_MAX = 3;

/** Looks made again because the run changed in between, before that is said as a refused start. */
const CHANGED_LOOKS_MAX = 3;

export function createAutomationLoop(dependencies: AutomationLoopDependencies): AutomationLoop {
  const { store } = dependencies;
  const now = () => (dependencies.now?.() ?? new Date()).toISOString();
  const looks = new Map<string, { again: boolean; timed: boolean; done: Promise<void> }>();
  const seenOf = new Map<string, Seen>();
  const stopping = new AbortController();
  const record = createAutomationRecord(store, dependencies.onStandingChanged);
  const standings = createStandings(now);
  const starter = createStarter({
    ...dependencies,
    ...record,
    authorized,
    stopping: stopping.signal,
  });
  const lookOnce = createLook({
    ...dependencies,
    ...record,
    ...standings,
    now,
    authorized,
    starter,
  });
  const timer = createHoldTimer((specId) => void look(specId, true), dependencies.lookAgainAfterMs);

  /** `timed`: nothing is known to have changed, so an expensive check may be left out. */
  function look(specId: string, timed = false): Promise<void> {
    const running = looks.get(specId);
    if (running) {
      running.again = true;
      running.timed &&= timed;

      return running.done;
    }

    const entry = { again: true, timed, done: Promise.resolve() };
    looks.set(specId, entry);
    entry.done = lookUntilSettled(specId, entry);

    return entry.done;
  }

  async function lookUntilSettled(
    specId: string,
    entry: { again: boolean; timed: boolean },
  ): Promise<void> {
    const seen = seenOf.get(specId) ?? { failures: 0 };
    seenOf.set(specId, seen);
    let changed = 0;
    try {
      do {
        while (entry.again && !stopping.signal.aborted) {
          const { timed } = entry;
          entry.again = false;
          entry.timed = true;
          try {
            const result = await lookOnce(specId, seen, timed, changed >= CHANGED_LOOKS_MAX);
            seen.failures = 0;
            changed = result === 'changed' ? changed + 1 : 0;
            if (result !== 'done') {
              entry.again = true;
              entry.timed = false;
            }
          } catch (error) {
            await failed(specId, seen, error);
          }
        }

        await lookAgainLater(specId, seen);
      } while (entry.again && !stopping.signal.aborted);
    } finally {
      // Nothing may be awaited since the last check of `again`: a look asked for in between is lost.
      looks.delete(specId);
    }
  }

  /**
   * Reports a failed look. One that keeps failing also becomes the standing the owner reads, and so does
   * the first one after a switch-on, which the owner waits for.
   */
  async function failed(specId: string, seen: Seen, error: unknown): Promise<void> {
    seen.failures += 1;
    if (seen.failures <= FAILED_LOOKS_MAX) {
      dependencies.onFailure(specId, error);
    }

    await record
      .update(specId, (stored) =>
        stored.state === 'on' && (seen.failures >= FAILED_LOOKS_MAX || !stored.standing)
          ? standings.stood(stored, { kind: 'stopped', cause: 'look-failed' }, stored.needsYou)
          : undefined,
      )
      .catch((unwritten: unknown) => {
        if (seen.failures === FAILED_LOOKS_MAX) {
          dependencies.onFailure(specId, unwritten);
        }
      });
  }

  /**
   * Keeps the timer for a Specification while something holds its automation, or its last look failed.
   * Not while an agent works (its Turn announces its end), and not while automation is paused or off, or
   * its record is damaged: that stays so until the owner acts. A record that cannot be read now may say
   * that something is waited for, so the timer reads it again.
   */
  async function lookAgainLater(specId: string, seen: Seen): Promise<void> {
    let stored: Awaited<ReturnType<typeof store.read>>;
    try {
      stored = await store.read(specId);
    } catch {
      timer.hold(specId, true);

      return;
    }

    if (stored === DAMAGED) {
      timer.hold(specId, false);

      return;
    }

    timer.hold(
      specId,
      stored?.state === 'on' &&
        (seen.failures > 0 ||
          seen.unsent !== undefined ||
          (stored.standing?.kind !== 'running' && stored.standing?.kind !== 'finished')),
    );
  }

  /** What the person automation starts agents for may do now, if they may run agents. */
  function authorized({ principal, specId }: StoredAutomation): RequestAuthorization | undefined {
    const authz = dependencies.authorizePrincipal(principal);

    return authz?.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.Manage,
      scope: specScope(dependencies.projectId?.(), specId),
    }) === true
      ? authz
      : undefined;
  }

  return {
    look: (specId) => look(specId),
    async lookAtAll({ except } = {}) {
      const others = (await store.list()).filter((specId) => specId !== except);
      await Promise.all(others.map((specId) => look(specId)));
    },
    set: (specId, request, principal) =>
      setAutomation({ ...dependencies, ...record }, specId, request, principal),
    starting: starter.starting,
    stop() {
      stopping.abort();
      timer.stop();
    },
  };
}
