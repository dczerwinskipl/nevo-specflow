import type { StepContext } from '../../operations/step-context';
import type {
  InterruptedChain,
  PRIOR_WORK_BRIEF_LIMITS,
  PriorAttempt,
  PriorAttemptCommit,
  PriorInterruption,
  RefusedFindings,
  UnconfirmedFindings,
} from '../../operations/prior-work';
import { unrecordedFindings } from '../../findings/apply';
import type { UnrecordedFinding } from '../../findings/model';
import { isSpecFlowRecord } from '../history/records';
import {
  RETURN_REQUESTED_CODE,
  securedDispositionOf,
  type AgentAttemptJournal,
} from '../journal/model';
import { SUSPENSION_REJECTED_CODE, SUSPENSION_TAKEN_OVER_CODE } from '../suspension/held';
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
    ...(action.interrupted ? { interrupted: true as const } : {}),
    ...(securedDispositionOf(journal) !== undefined
      ? { secured: securedDispositionOf(journal)! }
      : {}),
  };
}

/**
 * What an interrupted attempt's journal tells beyond its commit (ADR 0036): whether its work was
 * committed, the texts of the owner messages it never read, and its refused proposal (the agent's
 * claim). `undefined` for an attempt the owner did not interrupt. Pure.
 */
export function priorInterruptionOf(journal: AgentAttemptJournal): PriorInterruption | undefined {
  const interruption = journal.interruption;
  if (interruption === undefined) {
    return undefined;
  }

  const proposal = journal.proposal;

  return {
    work: interruption.work,
    undelivered: (journal.ownerMessages ?? [])
      .filter((message) => interruption.undelivered.includes(message.messageId))
      .map((message) => message.text),
    ...(proposal?.state === 'refused' && proposal.refusal
      ? {
          refused: {
            transition: proposal.transition,
            code: proposal.refusal.code,
            message: proposal.refusal.message,
            ...(proposal.input.feedback !== undefined ? { feedback: proposal.input.feedback } : {}),
          },
        }
      : {}),
  };
}

/**
 * What the refused finish in an attempt's journal said about findings, and why it never took effect
 * (ADR 0040). `undefined` without a refused finish, or when it said nothing about findings. Pure.
 */
export function refusedFindingsOf(journal: AgentAttemptJournal): RefusedFindings | undefined {
  const proposal = journal.proposal;
  const entries = proposal?.input.findings ?? [];
  if (proposal?.state !== 'refused' || entries.length === 0) {
    return undefined;
  }

  const code = proposal.refusal?.code;

  return {
    refused:
      code === SUSPENSION_REJECTED_CODE
        ? 'owner-rejected'
        : code === SUSPENSION_TAKEN_OVER_CODE || code === RETURN_REQUESTED_CODE
          ? 'attempt-ended'
          : 'not-accepted',
    findings: unrecordedFindings(entries),
  };
}

/** What makes two entries say the same, whatever id a recorded new finding got. */
const saidBy = (entry: UnrecordedFinding): string =>
  JSON.stringify(
    entry.change === 'raised'
      ? [entry.change, entry.place, entry.severity, entry.text]
      : [entry.change, entry.id, entry.text],
  );

/**
 * The step's unconfirmed findings: each entry once, from the newest attempt that wrote it, without
 * what a later suspension recorded and without changes of findings that are closed by now.
 */
function unconfirmedFindingsOf(
  context: StepContext,
  refused: ReadonlyMap<string, RefusedFindings>,
): UnconfirmedFindings[] {
  const open = new Set(context.findings?.open.map((finding) => finding.id));
  const said = new Set<string>();

  return (context.endedWithoutResult ?? []).flatMap((ended): UnconfirmedFindings[] => {
    const { recordedLater, agentAttemptId, ...attempt } = ended;
    const recorded = new Set(recordedLater.map(saidBy));
    const finish = refused.get(agentAttemptId);
    const findings = (finish?.findings ?? []).filter((entry) => {
      const key = saidBy(entry);
      if (
        said.has(key) ||
        recorded.has(key) ||
        (entry.change !== 'raised' && !open.has(entry.id))
      ) {
        return false;
      }

      said.add(key);

      return true;
    });

    return finish && findings.length > 0 ? [{ ...attempt, refused: finish.refused, findings }] : [];
  });
}

/** How many trail entries and dependencies get their commits; absent: all of them. */
export type AttemptCommitLimits = { readonly [K in keyof typeof PRIOR_WORK_BRIEF_LIMITS]: number };

/** The agent attempts the prior work names, within `limits`, in the order it names them. */
function priorAgentAttempts(context: StepContext, limits?: AttemptCommitLimits): string[] {
  const trail = context.handoffTrail ?? [];
  const dependencies = context.dependencies ?? [];
  const chains = [
    context.interrupted,
    context.handoffAttempt?.interruptedBefore,
    context.previousAttempt?.interruptedBefore,
  ].flatMap((chain) => chain?.attempts ?? []);
  const ids = [
    ...chains.map((entry) => entry.agentAttemptId),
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
 * lock-free. It also fills `unconfirmedFindings` from the journals of `endedWithoutResult`, which it
 * drops.
 */
export async function withAttemptCommits(
  source: Pick<AgentContextSource, 'attemptCommits' | 'interruptions' | 'refusedFindings'>,
  compiled: StepContext,
  limits?: AttemptCommitLimits,
): Promise<StepContext> {
  const { endedWithoutResult, ...rest } = compiled;
  const refused =
    endedWithoutResult && source.refusedFindings
      ? await source.refusedFindings(
          compiled.subject.specId,
          endedWithoutResult.map((ended) => ended.agentAttemptId),
        )
      : new Map<string, RefusedFindings>();
  const unconfirmedFindings = unconfirmedFindingsOf(compiled, refused);
  const context: StepContext = {
    ...rest,
    ...(unconfirmedFindings.length > 0 ? { unconfirmedFindings } : {}),
  };
  const ids = priorAgentAttempts(context, limits);
  if (ids.length === 0) {
    return context;
  }

  const commits = await source.attemptCommits(context.subject.specId, ids);

  const interruptions = source.interruptions
    ? await source.interruptions(context.subject.specId, ids)
    : new Map<string, PriorInterruption>();
  const chainOf = (chain: InterruptedChain): InterruptedChain => ({
    ...chain,
    attempts: chain.attempts.map((entry) => {
      const id = entry.agentAttemptId;
      const commit = id !== undefined ? commits.get(id) : undefined;
      const interruption = id !== undefined ? interruptions.get(id) : undefined;

      return {
        ...entry,
        ...(commit ? { commit } : {}),
        ...(interruption ? { interruption } : {}),
      };
    }),
  });
  const commitOf = <T extends Pick<PriorAttempt, 'agentAttemptId' | 'interruptedBefore'>>(
    attempt: T,
  ): T => {
    const commit =
      attempt.agentAttemptId !== undefined ? commits.get(attempt.agentAttemptId) : undefined;

    return {
      ...attempt,
      ...(commit ? { commit } : {}),
      ...(attempt.interruptedBefore
        ? { interruptedBefore: chainOf(attempt.interruptedBefore) }
        : {}),
    };
  };

  return {
    ...context,
    ...(context.interrupted ? { interrupted: chainOf(context.interrupted) } : {}),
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
