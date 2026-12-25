import { activeAttempt, decide } from '@nevo/workflow';

import { SpecificationBusyError, WorkflowError } from '../../errors';
import { attemptCommitRequired } from '../../attempt-commit-admission';
import { inspectActionsWithCandidates } from '../../operations/actions';
import type {
  AgentInterruptOption,
  AgentInterruptUnavailableReason,
  AgentOption,
  InterruptedAttempt,
  StartBlocker,
} from '../../operations/actions';
import { loadSubject } from '../../operations/loaded-execution';
import { agentAttemptBindingOf, type WorkflowSubject } from '../../state/model';
import type { ExecutionSnapshot } from '../../state/store';
import type { AgentAttemptDependencies } from '../dependencies';
import { AttributionRefusalError } from '../boundary/attribution';
import { workSecureOptionOf, type WorkSecureOption } from '../work-snapshot/decide';
import { currentPostActionOf, waitActionOf, type AgentAttemptJournal } from '../journal/model';
import { interruptJournalRefusal, readInterruptionWork } from './interrupt';
import { verifyInterruptionWork } from './verify';
import { hasInterruptionWork, interruptionPathsOf, interruptsDigestOf } from './work';

/** Most paths an interrupt check names (`count` is their total); the same as the contract's. */
export const AGENT_INTERRUPT_PATHS_MAX = 50;

/** The projection reason of a refusal met outside the journal's own rows, when it has one. */
export function interruptReasonOf(error: unknown): AgentInterruptUnavailableReason | undefined {
  if (error instanceof SpecificationBusyError) {
    switch (error.busy.cause) {
      case 'agent-turn':
        return 'agent-working';
      case 'agent-turn-unknown':
        return 'outcome-unknown';
      case 'write-in-progress':
        return 'write-in-progress';
      default:
        return 'checkout-busy';
    }
  }

  if (!(error instanceof WorkflowError)) {
    return undefined;
  }

  switch (error.code) {
    case 'WORKFLOW_SUSPENSION_HELD':
      return 'held-suspension';
    case 'WORKFLOW_STATE_CORRUPT':
      return 'facts-unreadable';
    default:
      return undefined;
  }
}

/**
 * Rows 3, 5–10 and 12 of the interrupt's refusals, judged lock-free and Git-free on the journal,
 * the last Turn's claim and the Specification's attempt-commit holds; `undefined` when none applies.
 */
async function journalRefusal(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<
  { readonly error: WorkflowError; readonly reason?: AgentInterruptUnavailableReason } | undefined
> {
  const wait = await dependencies.workflow.holds.attemptCommit?.(journal.subject.specId);
  if (wait !== undefined) {
    return {
      error: attemptCommitRequired(wait),
      reason:
        wait.reason === 'attempt-commit-failed'
          ? 'attempt-commit-failed'
          : wait.reason === 'held-suspension'
            ? 'held-suspension'
            : 'attempt-commit-pending',
    };
  }

  return interruptJournalRefusal(dependencies, journal);
}

/**
 * Whether the owner can interrupt the attempt of `journal` now, for its projection
 * (`AgentAttemptView.interrupt`): lock-free and Git-free, from the journal, the last Turn's claim,
 * the attempt-commit holds and the ledger. The interrupt judges the checkout again.
 */
export async function interruptOptionOf(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<AgentInterruptOption> {
  const refused = await journalRefusal(dependencies, journal);
  if (refused !== undefined) {
    return { kind: 'unavailable', reason: refused.reason ?? 'checkout-busy' };
  }

  const work = await readInterruptionWork(dependencies, journal);
  if (work === undefined) {
    return { kind: 'unavailable', reason: 'facts-unreadable' };
  }

  return {
    kind: 'available',
    work: hasInterruptionWork(work) ? 'commit' : 'none',
    count: interruptionPathsOf(work).length,
    digest: interruptsDigestOf(journal, work),
  };
}

export interface AgentInterruptCheckInput {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
}

/** The successor's agent option, as `AgentInterruptCheck.successor` states it. */
export interface AgentInterruptSuccessor {
  readonly step: string;
  readonly agent: AgentOption;
  readonly blockers?: readonly StartBlocker[];
}

export interface AgentInterruptCheck {
  readonly interrupt:
    | {
        readonly kind: 'available';
        readonly work: 'none' | 'commit';
        readonly paths: readonly string[];
        readonly count: number;
        readonly digest: string;
        /** Whether the work can be set aside or discarded instead (ADR 0037); absent without work. */
        readonly secure?: WorkSecureOption;
      }
    | {
        readonly kind: 'unavailable';
        readonly code: string;
        readonly reason?: AgentInterruptUnavailableReason;
        readonly message: string;
        readonly paths?: readonly string[];
      };
  readonly successor?: AgentInterruptSuccessor;
}

function unavailable(
  error: WorkflowError,
  reason?: AgentInterruptUnavailableReason,
): AgentInterruptCheck['interrupt'] {
  const paths = error instanceof AttributionRefusalError ? error.attribution.paths : undefined;

  return {
    kind: 'unavailable',
    code: error.code,
    ...(reason !== undefined ? { reason } : {}),
    message: error.message,
    ...(paths !== undefined ? { paths: paths.slice(0, AGENT_INTERRUPT_PATHS_MAX) } : {}),
  };
}

/**
 * The snapshot with the interrupt of `step#attempt` applied in memory (core `decide`, nothing
 * written): what the next attempt of the step is judged on.
 */
function interruptedSnapshot(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  input: AgentInterruptCheckInput,
  at: string,
): ExecutionSnapshot {
  const loaded = loadSubject(dependencies.workflow.catalogue, snapshot, input.subject);
  const { nextRun } = decide(loaded.definition, loaded.run, {
    kind: 'interrupt',
    at,
    step: input.step,
    attempt: input.attempt,
  });
  if (input.subject.kind === 'specification') {
    const specification = snapshot.specification!;

    return {
      ...snapshot,
      specification: { ...specification, value: { ...specification.value, run: nextRun } },
    };
  }

  const taskId = input.subject.taskId;

  return {
    ...snapshot,
    runs: snapshot.runs.map((entry) =>
      entry.value.taskId === taskId ? { ...entry, value: { ...entry.value, run: nextRun } } : entry,
    ),
  };
}

/**
 * The next attempt of the step as it would be judged once the attempt is interrupted (its work
 * treated as committed): readiness, entry gates and the agent option of a new Session, from the
 * action projection of the run with the interrupt applied in memory; as in the Runtime's own read
 * of the projection, the option carries what the Runtime chooses the default from. `undefined` when it cannot be
 * judged (the interrupt itself would be refused).
 */
async function successorOf(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  input: AgentInterruptCheckInput,
): Promise<AgentInterruptSuccessor | undefined> {
  const { workflow } = dependencies;
  let interrupted: ExecutionSnapshot;
  try {
    interrupted = interruptedSnapshot(dependencies, snapshot, input, workflow.now().toISOString());
  } catch {
    return undefined;
  }

  const projection = await inspectActionsWithCandidates(
    {
      ...workflow,
      store: {
        ...workflow.store,
        read: (specId: string) =>
          specId === input.subject.specId
            ? Promise.resolve(interrupted)
            : workflow.store.read(specId),
      },
    },
    input.subject,
  );
  const position = projection.position;
  if (position.kind === 'ready') {
    return { step: position.next.step.id, agent: position.next.agent };
  }

  if (position.kind === 'blocked' && position.next) {
    return {
      step: position.next.step.id,
      agent: position.next.agent,
      ...(position.blockers.length > 0 ? { blockers: position.blockers } : {}),
    };
  }

  return undefined;
}

/**
 * `GET .../agent-execution/interrupt/check`: whether the interrupt of `step#attempt` can run now,
 * with the checkout read (explain before action), and how the next attempt of the step would be
 * judged after it. Lock-free and read-only; the interrupt judges everything again in its section.
 */
export async function checkAgentInterrupt(
  dependencies: AgentAttemptDependencies,
  input: AgentInterruptCheckInput,
): Promise<AgentInterruptCheck> {
  const { workflow } = dependencies;
  const snapshot = await workflow.store.read(input.subject.specId);
  const run = loadSubject(workflow.catalogue, snapshot, input.subject).run;
  const active = activeAttempt(run);
  const binding =
    active?.step === input.step && active.attempt === input.attempt
      ? agentAttemptBindingOf(active)
      : undefined;
  const journal = binding ? await dependencies.journal.read(binding.attemptId) : undefined;
  if (!journal) {
    return {
      interrupt: unavailable(
        new WorkflowError(
          'WORKFLOW_ATTEMPT_MISMATCH',
          `${input.step}#${String(input.attempt)} is not the active agent attempt any more.`,
        ),
      ),
    };
  }

  const successor = await successorOf(dependencies, snapshot, input);
  const withSuccessor = (interrupt: AgentInterruptCheck['interrupt']): AgentInterruptCheck => ({
    interrupt,
    ...(successor ? { successor } : {}),
  });
  if (journal.interruption !== undefined) {
    return withSuccessor(
      unavailable(
        new WorkflowError(
          'WORKFLOW_ATTEMPT_INTERRUPTED',
          'You interrupted this attempt already; repeat that request to complete it.',
        ),
      ),
    );
  }

  const refused = await journalRefusal(dependencies, journal);
  if (refused !== undefined) {
    return withSuccessor(unavailable(refused.error, refused.reason));
  }

  const work = await readInterruptionWork(dependencies, journal);
  if (work === undefined) {
    return withSuccessor(
      unavailable(
        new WorkflowError(
          'WORKFLOW_STATE_CORRUPT',
          "The Specification is not available in the agent's checkout.",
        ),
        'facts-unreadable',
      ),
    );
  }

  const digest = interruptsDigestOf(journal, work);
  let declared;
  try {
    const facts = await dependencies.boundary.facts(journal.workspaceId);
    declared = facts === undefined ? [] : verifyInterruptionWork(facts, journal, work);
  } catch (error) {
    if (error instanceof WorkflowError) {
      return withSuccessor(unavailable(error, interruptReasonOf(error)));
    }

    throw error;
  }

  const paths = interruptionPathsOf({ documents: work.documents, declared });
  const hasWork = hasInterruptionWork({ documents: work.documents, declared });

  return withSuccessor({
    kind: 'available',
    work: hasWork ? 'commit' : 'none',
    paths: paths.slice(0, AGENT_INTERRUPT_PATHS_MAX),
    count: paths.length,
    digest,
    ...(hasWork
      ? { secure: await workSecureOptionOf(dependencies, journal.workspaceId, declared) }
      : {}),
  });
}

/**
 * The attempt the owner interrupted, while the subject's run rests ready at its step with it as the
 * last record (`ActionProjection.interrupted`): who worked on it, when, and where the commit of its
 * work stands. `undefined` otherwise, or when its journal is not in this Project Home. Lock-free.
 */
export async function interruptedAttemptOf(
  dependencies: Pick<AgentAttemptDependencies, 'workflow' | 'journal'>,
  subject: WorkflowSubject,
): Promise<InterruptedAttempt | undefined> {
  const snapshot = await dependencies.workflow.store.read(subject.specId);
  let run;
  try {
    run = loadSubject(dependencies.workflow.catalogue, snapshot, subject).run;
  } catch {
    return undefined;
  }

  const last = run.attempts.at(-1);
  const binding = last?.outcome?.kind === 'interrupted' ? agentAttemptBindingOf(last) : undefined;
  if (run.position.state !== 'ready' || !binding) {
    return undefined;
  }

  const journal = await dependencies.journal.read(binding.attemptId);
  const interruption = journal?.interruption;
  if (!journal || !interruption) {
    return undefined;
  }

  // The action that waits (a discard's snapshot before the commit, ADR 0037), else the commit.
  const action =
    currentPostActionOf(journal) ??
    journal.postActions?.find((entry) => entry.kind === 'attempt-commit');
  const made =
    action?.state === 'done' ? action.outcomes?.find((entry) => entry.commit) : undefined;
  const failed = action?.outcomes?.find((entry) => entry.status === 'failed');
  const sha = made?.commit?.sha;
  const declared = new Set(interruption.judged.declared.map((entry) => entry.path));
  const files = made?.commit?.paths?.filter((path) => declared.has(path)).length;
  const actor = journal.actor.details;

  return {
    attemptId: journal.operationId,
    step: journal.step,
    attempt: journal.attempt,
    provider: actor.provider,
    ...(actor.model !== undefined ? { model: actor.model } : {}),
    at: interruption.decision.at,
    work: interruption.work,
    commit: {
      state:
        action === undefined || (action.state === 'done' && sha === undefined)
          ? 'none'
          : action.state === 'done'
            ? 'committed'
            : action.state === 'failed'
              ? 'failed'
              : 'pending',
      ...(sha !== undefined ? { sha } : {}),
      ...(files !== undefined && sha !== undefined ? { files } : {}),
      ...(action?.state === 'failed' && failed?.code !== undefined ? { code: failed.code } : {}),
      ...(action?.state === 'failed' && failed?.gitMessage !== undefined
        ? { gitMessage: failed.gitMessage }
        : {}),
      ...(made?.by === 'owner' ? { by: 'owner' as const } : {}),
      ...(action !== undefined && action.state !== 'done' ? { action: waitActionOf(action) } : {}),
    },
  };
}

/** The interrupt as `workflow actions` states it: of the active agent attempt, or after it. */
export type AgentInterruptFacts =
  | {
      readonly kind: 'active';
      readonly step: string;
      readonly attempt: number;
      readonly option: AgentInterruptOption;
    }
  | { readonly kind: 'interrupted'; readonly interrupted: InterruptedAttempt };

/**
 * Whether the subject's active agent attempt can be interrupted now (Git-free), or the attempt the
 * owner interrupted while the run rests ready at its step; `undefined` otherwise. Lock-free.
 */
export async function agentInterruptFactsOf(
  dependencies: AgentAttemptDependencies,
  subject: WorkflowSubject,
): Promise<AgentInterruptFacts | undefined> {
  const snapshot = await dependencies.workflow.store.read(subject.specId);
  let run;
  try {
    run = loadSubject(dependencies.workflow.catalogue, snapshot, subject).run;
  } catch {
    return undefined;
  }

  const active = activeAttempt(run);
  const binding = active ? agentAttemptBindingOf(active) : undefined;
  if (active && binding) {
    const journal = await dependencies.journal.read(binding.attemptId);
    if (!journal) {
      return undefined;
    }

    const phase = (await dependencies.finalize.claim(journal.turns.at(-1)!.invocationId))?.phase;

    return {
      kind: 'active',
      step: active.step,
      attempt: active.attempt,
      option:
        phase === 'admitted' || phase === 'dispatched'
          ? { kind: 'unavailable', reason: 'agent-working' }
          : phase === 'unknown'
            ? { kind: 'unavailable', reason: 'outcome-unknown' }
            : await interruptOptionOf(dependencies, journal),
    };
  }

  const interrupted = await interruptedAttemptOf(dependencies, subject);

  return interrupted ? { kind: 'interrupted', interrupted } : undefined;
}
