import type { StepContext } from '../../operations/step-context';
import type {
  PRIOR_WORK_BRIEF_LIMITS,
  PriorAttempt,
  PriorAttemptCommit,
} from '../../operations/prior-work';
import { isSpecFlowRecord } from '../history/records';
import type { AgentAttemptJournal } from '../journal/model';
import type { AgentContextSource } from './gather';

/**
 * The commit an agent attempt's attempt commit made, from its journal, with SpecFlow's own records
 * of the Specification in `directory` (its manifest, run records and Task records) left out of its
 * files: they are not the attempt's work. Pure.
 */
export function attemptCommitOf(
  journal: AgentAttemptJournal,
  directory: string | undefined,
): PriorAttemptCommit {
  const action = journal.postActions?.find((entry) => entry.kind === 'attempt-commit');
  if (!action) {
    return { state: 'none' };
  }

  if (action.state !== 'done') {
    return { state: action.state };
  }

  const made = action.outcomes?.find((entry) => entry.commit);
  const commit = made?.commit;
  if (commit?.sha === undefined) {
    return { state: 'none' };
  }

  return {
    state: 'committed',
    sha: commit.sha,
    ...(commit.paths
      ? {
          files: commit.paths.filter(
            (path) => directory === undefined || !isSpecFlowRecord(path, directory),
          ),
        }
      : {}),
    ...(commit.truncated ? { truncated: true as const } : {}),
    ...(made?.by === 'owner' ? { byOwner: true as const } : {}),
    ...(action.suspended ? { suspended: true as const } : {}),
  };
}

/** How many trail entries and dependencies get their commits; absent: all of them. */
export type AttemptCommitLimits = { readonly [K in keyof typeof PRIOR_WORK_BRIEF_LIMITS]: number };

/** The agent attempts the prior work names, within `limits`, in the order it names them. */
function priorAgentAttempts(context: StepContext, limits?: AttemptCommitLimits): string[] {
  const trail = context.handoffTrail ?? [];
  const dependencies = context.dependencies ?? [];
  const ids = [
    context.handoffAttempt?.agentAttemptId,
    ...trail
      .slice(0, limits?.handoffTrail ?? trail.length)
      .map((entry) =>
        entry.handoff.kind === 'attempt' ? entry.handoff.attempt.agentAttemptId : undefined,
      ),
    context.previousAttempt?.agentAttemptId,
    ...dependencies
      .slice(0, limits?.dependencies ?? dependencies.length)
      .flatMap((dependency) => dependency.steps.map((step) => step.agentAttemptId)),
  ];

  return [...new Set(ids.filter((id) => id !== undefined))];
}

/**
 * The step context with the commit of the agent attempts its prior work names, read from the local
 * attempt journals in one batch (`unknown` where this Project Home has none). `limits`: only the
 * attempts the brief shows (`PRIOR_WORK_BRIEF_LIMITS`); the others keep no `commit`. Read-only and
 * lock-free.
 */
export async function withAttemptCommits(
  source: Pick<AgentContextSource, 'attemptCommits'>,
  context: StepContext,
  limits?: AttemptCommitLimits,
): Promise<StepContext> {
  const ids = priorAgentAttempts(context, limits);
  if (ids.length === 0) {
    return context;
  }

  const commits = await source.attemptCommits(context.subject.specId, ids);

  const commitOf = <T extends Pick<PriorAttempt, 'agentAttemptId'>>(attempt: T): T => {
    const commit =
      attempt.agentAttemptId !== undefined ? commits.get(attempt.agentAttemptId) : undefined;

    return commit ? { ...attempt, commit } : attempt;
  };

  return {
    ...context,
    ...(context.handoffAttempt ? { handoffAttempt: commitOf(context.handoffAttempt) } : {}),
    ...(context.handoffTrail
      ? {
          handoffTrail: context.handoffTrail.map((entry) =>
            entry.handoff.kind === 'attempt'
              ? {
                  ...entry,
                  handoff: { ...entry.handoff, attempt: commitOf(entry.handoff.attempt) },
                }
              : entry,
          ),
        }
      : {}),
    ...(context.previousAttempt ? { previousAttempt: commitOf(context.previousAttempt) } : {}),
    ...(context.dependencies
      ? {
          dependencies: context.dependencies.map((dependency) => ({
            ...dependency,
            steps: dependency.steps.map(commitOf),
          })),
        }
      : {}),
  };
}
