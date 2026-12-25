import type { AutomationCause, AutomationStanding } from '@nevo/specflow-contracts/automation';
import type { AutomationDecision } from '@nevo/specflow-engine';

import type { StoredAutomation } from './store';
import type { AutomationView } from './view';

export type Standing = Pick<AutomationStanding, 'kind' | 'cause' | 'source'>;
export type Standings = ReturnType<typeof createStandings>;

/** What a look writes into the record. */
export function createStandings(now: () => string) {
  /** The record with what a look found. Automation switches itself off once every Task is completed. */
  function said(
    stored: StoredAutomation,
    decision: AutomationDecision,
    standing: Pick<AutomationStanding, 'kind' | 'cause' | 'source'>,
    progress: StoredAutomation['progress'],
  ): StoredAutomation {
    return {
      ...stood(stored, standing, needsOf(decision)),
      ...foundIn(decision),
      progress,
      ...(standing.kind === 'finished'
        ? { state: 'off' as const, revision: stored.revision + 1 }
        : {}),
    };
  }

  /** The standing gets a new number only when it says something else. */
  function stood(
    stored: StoredAutomation,
    { kind, cause, source }: Pick<AutomationStanding, 'kind' | 'cause' | 'source'>,
    needsYou: StoredAutomation['needsYou'],
  ): StoredAutomation {
    const { standing: before, lastNumber, ...rest } = stored;
    const same =
      before?.kind === kind &&
      before.cause === cause &&
      before.source === source &&
      needsKey(stored.needsYou) === needsKey(needsYou);

    return same
      ? stored
      : {
          ...rest,
          needsYou,
          standing: {
            number: (before?.number ?? lastNumber ?? 0) + 1,
            kind,
            ...(cause !== undefined ? { cause } : {}),
            ...(source !== undefined ? { source } : {}),
            since: now(),
          },
        };
  }

  return { said, stood };
}

/** The Specification has no work any more. */
export const switchedOff = (
  stored: StoredAutomation,
  progress: StoredAutomation['progress'],
): StoredAutomation => ({
  ...stored,
  revision: stored.revision + 1,
  state: 'off',
  needsYou: [],
  queued: [],
  missing: [],
  progress,
});

export const progressOf = (view: AutomationView, tasks: readonly string[]) => ({
  completed: view.completed(tasks),
  total: tasks.length,
});

export const foundIn = ({ queued, missing }: AutomationDecision) => ({
  queued: [...queued],
  missing: [...missing],
});

/** An open attempt holds everything, never one Task, so its end is no cause here. */
const needsOf = ({ needsYou }: AutomationDecision): StoredAutomation['needsYou'] =>
  needsYou.map(({ cause, ...need }) => ({
    ...need,
    cause: cause === 'agent-ended' ? 'agent-failed' : cause,
  }));

const needsKey = (needs: StoredAutomation['needsYou']): string =>
  JSON.stringify(needs.map(({ taskId, cause, source }) => [taskId, cause, source ?? null]));

/** The Engine's standing with why the Turn of an open attempt ended, which only the Runtime knows. */
export function standingOf(
  { standing: { kind, cause, source } }: AutomationDecision,
  ends: ReadonlyMap<string, AutomationCause>,
): Pick<AutomationStanding, 'kind' | 'cause' | 'source'> {
  return {
    kind,
    ...(cause !== undefined
      ? {
          cause:
            cause === 'agent-ended' ? (ends.get(source ?? '') ?? 'agent-outcome-unknown') : cause,
        }
      : {}),
    ...(source !== undefined ? { source } : {}),
  };
}
