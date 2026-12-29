import {
  applySavedAnswers,
  type AgentAttemptDependencies,
  type AnsweredAttempt,
  type SavedAnswersRun,
} from '@nevo/specflow-engine';

import { createHoldTimer } from '../hold-timer';

/** Every checkout: a wait may end in one that nobody names (Git in a terminal, another process). */
const ALL = 'all';

/** What went wrong with an answer, for the log; `undefined`: it was applied and committed, or waits. */
function problemOf({ outcome }: AnsweredAttempt): { code: string; message: string } | undefined {
  switch (outcome.kind) {
    case 'needs-review':
      return { code: outcome.reason.code, message: 'A saved answer could not be applied' };
    case 'failed':
      return { code: outcome.reason.code, message: 'A saved answer could not be finished' };
    case 'applied': {
      const failed = outcome.postActions.find((action) => action.status === 'failed');

      return failed
        ? { code: failed.code, message: 'The commit of a saved answer failed' }
        : undefined;
    }

    case 'waits':
    case 'withdrawn':
      return undefined;
  }
}

/**
 * Applies the owner's saved answers to agents' results (ADR 0049): when the Turn that held the checkout
 * settled, before the next agent, when the Runtime starts, after a successful change over HTTP (it may
 * have ended what an answer waits for), and about once a minute while one waits or failed. It never rejects: an
 * answer that is left keeps the next agent from starting, so nothing is lost.
 */
export function createSavedAnswers(
  open: () => Promise<AgentAttemptDependencies>,
  warn: (fields: object, message: string) => void,
) {
  const timer = createHoldTimer(() => void apply());
  let looking: Promise<void> | undefined;
  /** The records reported last: each look of a project with a broken one would repeat them. */
  let reported = '';

  function reportUnread({ unreadable, truncated }: SavedAnswersRun): void {
    const unread = JSON.stringify([unreadable, truncated]);
    if (unread !== reported && (unreadable.length > 0 || truncated)) {
      warn(
        { unreadable, truncated },
        'Agent attempt records could not be read; no agent starts, since they may hold saved answers',
      );
    }

    reported = unread;
  }

  async function apply(workspaceId?: string): Promise<void> {
    try {
      const run = await applySavedAnswers(await open(), workspaceId);
      const { answers } = run;
      reportUnread(run);
      for (const answer of answers) {
        const problem = problemOf(answer);
        if (problem) {
          warn({ attemptId: answer.attemptId, code: problem.code }, problem.message);
        }
      }

      // One that failed may still be saved: the next look finds it, or nothing.
      const again = answers.some(({ outcome }) => ['waits', 'failed'].includes(outcome.kind));
      if (again || workspaceId === undefined) {
        timer.hold(ALL, again);
      }
    } catch (error) {
      timer.hold(ALL, true);
      warn({ err: error }, 'Saved answers could not be applied');
    }
  }

  return {
    apply,
    /** {@link apply} for every checkout, once for any number of calls that come before it ran. */
    look(): void {
      looking ??= Promise.resolve().then(() => {
        looking = undefined;

        return apply();
      });
    },
    stop: () => timer.stop(),
  };
}
