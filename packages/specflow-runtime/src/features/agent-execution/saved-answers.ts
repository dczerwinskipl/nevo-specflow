import {
  COMMIT_QUEUED,
  applySavedAnswers,
  type AgentAttemptDependencies,
  type AnsweredAttempt,
  type SavedAnswersRun,
} from '@nevo/specflow-engine';

import { createHoldTimer } from '../hold-timer';

/** Every checkout: a wait may end in one that nobody names (Git in a terminal, another process). */
const ALL = 'all';

const uncommittedOf = ({ outcome }: AnsweredAttempt) =>
  outcome.kind === 'applied' ? outcome.uncommitted : undefined;

/** What went wrong with an answer, for the log; `undefined`: it was applied and committed, or waits. */
function problemOf(answer: AnsweredAttempt): { code: string; message: string } | undefined {
  const { outcome } = answer;
  switch (outcome.kind) {
    case 'needs-review':
      return { code: outcome.reason.code, message: 'A saved answer could not be applied' };
    case 'failed':
      return { code: outcome.reason.code, message: 'A saved answer could not be finished' };
    case 'applied': {
      const uncommitted = uncommittedOf(answer);

      return uncommitted && uncommitted.code !== COMMIT_QUEUED
        ? { code: uncommitted.code, message: 'A saved answer was applied but not committed' }
        : undefined;
    }

    case 'waits':
    case 'withdrawn':
      return undefined;
  }
}

/** Something of the answer is left to do: it was not applied, or its commit was not made. */
const isTriedAgain = (answer: AnsweredAttempt): boolean =>
  ['waits', 'failed'].includes(answer.outcome.kind) || uncommittedOf(answer) !== undefined;

/**
 * Applies the owner's saved answers to agents' results (ADR 0049): when the Turn that held the checkout
 * settled, before the next agent, when the Runtime starts, after a successful change over HTTP (it may
 * have ended what an answer waits for), and about once a minute while one waits or failed, or its commit
 * did. It never rejects: an answer that is left keeps the next agent from starting, and the Git state says
 * which commit is missing, so nothing is lost.
 */
export function createSavedAnswers(
  open: () => Promise<AgentAttemptDependencies>,
  warn: (fields: object, message: string) => void,
) {
  const timer = createHoldTimer(() => void apply());
  let looking: Promise<void> | undefined;
  /** The records reported last: each look of a project with a broken one would repeat them. */
  let reported = '';
  /** The problem reported last of each answer that is tried again, for the same reason. */
  const problems = new Map<string, string>();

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
        const { attemptId } = answer;
        const problem = problemOf(answer);
        if (problem && problems.get(attemptId) !== problem.code) {
          warn({ attemptId, code: problem.code }, problem.message);
        }

        if (problem && isTriedAgain(answer)) {
          problems.set(attemptId, problem.code);
        } else {
          problems.delete(attemptId);
        }
      }

      // One that failed may still be saved: the next look finds it, or nothing.
      const again = answers.some(isTriedAgain);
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
