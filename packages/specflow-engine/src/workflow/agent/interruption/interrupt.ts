import { activeAttempt, decide, findStep, type RunPosition } from '@nevo/workflow';

import { SpecificationBusyError, WorkflowError } from '../../errors';
import { attemptCommitRequired } from '../../attempt-commit-admission';
import { assertOwner } from '../../operations/actors';
import { isoNow, loadSubject, ofSubject } from '../../operations/loaded-execution';
import type { AgentInterruptUnavailableReason } from '../../operations/actions';
import type { PostActionResult } from '../../operations/post-actions';
import { ExecutionWorkingSet } from '../../operations/working-set';
import {
  agentAttemptBindingOf,
  type AttemptRecord,
  type OwnerActor,
  type WorkflowSubject,
} from '../../state/model';
import type { ExecutionSnapshot } from '../../state/store';
import type { AgentAttemptDependencies } from '../dependencies';
import { runAgentPostActions } from '../finalize/post-actions';
import {
  AGENT_DIRTY_PATHS_MAX,
  agentPostActionId,
  pendingAgentOwnerMessages,
  type AgentAttemptJournal,
  type AgentDeclaredPath,
  isSecuredWorkDisposition,
} from '../journal/model';
import { assertNoGitOperation } from '../boundary/git-operation';
import { currentTurnClaim } from '../owner/claim';
import { leaveTaskChangeAsNote } from '../task-change/leave-note';
import { assertWorkSecurable, securePostActions } from '../work-snapshot/decide';
import { verifyInterruptionWork } from './verify';
import {
  hasInterruptionWork,
  interruptionWorkOf,
  interruptRequestDigest,
  interruptsDigestOf,
  type InterruptionWork,
} from './work';

/**
 * The owner's interrupt of an open agent attempt (ADR 0036): the attempt ends `interrupted`, the run
 * rests `ready` at the same step, and the attempt's work is committed as work in progress under its
 * own attribution (`Nevo-Outcome: interrupted`), so the next attempt of the step (another agent, a
 * new Session) continues from a clean checkout. In one control-lock section:
 *
 * 1. the refusals, in the order of the design's table (an unsettled Turn, an open write, a held or
 *    pending decision, another attempt's commit, work that cannot be attributed to the attempt);
 * 2. the decision recorded (`interrupting`): from here the attempt's paths are held and no Turn,
 *    Continue, Take over, Return or owner message of it is accepted;
 * 3. the run change (core `interrupt`) written as the attempt's own write (its last Turn), so its
 *    commit takes it;
 * 4. `interrupted`, with the attempt commit pending; it runs after the section.
 *
 * The same request again completes or replays it; a crash after 2 is completed by recovery
 * ({@link recoverInterruption}). Nothing is discarded, stashed or adopted.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;

export interface InterruptAgentAttemptInput {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
  /** Only the owner interrupts, from trusted Runtime/CLI context. */
  readonly actor: OwnerActor;
  readonly requestId: string;
  /**
   * `commit` when the attempt left work (it is committed as work in progress), else `none`;
   * `set-aside` or `discard` (ADR 0037): the agent's files are secured on a private ref and cleaned
   * back to HEAD, and only SpecFlow's records and documents are committed. Recoverable until it is
   * dropped or the Specification closes.
   */
  readonly work: 'none' | 'commit' | 'set-aside' | 'discard';
  /** Required for `discard`: the owner confirmed it (CLI `--yes`). */
  readonly confirmDestructive?: boolean;
  /** The interrupt's digest as shown (`interrupt.digest`); a changed attempt refuses. */
  readonly interruptsDigest: string;
}

export interface InterruptAgentAttemptResult {
  readonly subject: WorkflowSubject;
  readonly interrupted: {
    readonly attemptId: string;
    readonly step: string;
    readonly attempt: number;
  };
  readonly position: RunPosition;
  readonly postActions: readonly PostActionResult[];
  readonly replayed?: true;
}

function mismatch(message: string): never {
  throw new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', message);
}

function named(input: Pick<InterruptAgentAttemptInput, 'step' | 'attempt'>): string {
  return `${input.step}#${String(input.attempt)}`;
}

/** The record of `step#attempt` and its agent journal; `undefined` when it is no agent attempt. */
async function attemptOf(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  input: Pick<InterruptAgentAttemptInput, 'subject' | 'step' | 'attempt'>,
): Promise<{ readonly record: AttemptRecord; readonly journal: AgentAttemptJournal } | undefined> {
  const record = loadSubject(
    dependencies.workflow.catalogue,
    snapshot,
    input.subject,
  ).run.attempts.find((entry) => entry.step === input.step && entry.attempt === input.attempt);
  const attemptId = agentAttemptBindingOf(record)?.attemptId;
  const journal = attemptId !== undefined ? await dependencies.journal.read(attemptId) : undefined;

  return record && journal ? { record, journal } : undefined;
}

/**
 * Rows 5–10 of the interrupt's refusals, judged on the journal and the last Turn's claim (lock-free
 * readers judge them the same way; the operation again in its section): `undefined` when none
 * applies.
 */
/** A refusal of the interrupt with the projection's reason for it. */
export interface InterruptRefusal {
  readonly reason: AgentInterruptUnavailableReason;
  readonly error: WorkflowError;
}

const refusal = (
  reason: AgentInterruptUnavailableReason,
  error: WorkflowError,
): InterruptRefusal => ({
  reason,
  error,
});

export async function interruptJournalRefusal(
  dependencies: Pick<AgentAttemptDependencies, 'finalize'>,
  journal: AgentAttemptJournal,
): Promise<InterruptRefusal | undefined> {
  const { turn, phase } = await currentTurnClaim(dependencies, journal);
  const sessionId = journal.actor.details.sessionId ?? '';
  if (phase === 'unknown') {
    return refusal(
      'outcome-unknown',
      new SpecificationBusyError(
        "SpecFlow cannot tell whether the agent's process is still running; check its outcome before interrupting.",
        { cause: 'agent-turn-unknown', sessionId },
        { operationId: turn.invocationId, sessionId },
      ),
    );
  }

  if (phase === 'admitted' || phase === 'dispatched') {
    return refusal(
      'agent-working',
      new SpecificationBusyError(
        'The agent is still working on this attempt; stop it and wait until it has stopped before interrupting.',
        { cause: 'agent-turn', sessionId },
        { operationId: turn.invocationId, sessionId },
      ),
    );
  }

  const open = await dependencies.finalize.openWrites(turn.invocationId);
  if (open.length > 0) {
    return refusal(
      'write-in-progress',
      new SpecificationBusyError(
        `A document change of the agent's last Turn is still being written (${open.join(', ')}); interrupt once it has finished.`,
        { cause: 'write-in-progress' },
      ),
    );
  }

  if (journal.proposal?.state === 'held' || journal.suspension?.state === 'confirming') {
    return refusal(
      'held-suspension',
      new WorkflowError(
        'WORKFLOW_SUSPENSION_HELD',
        "The agent's suspension waits for your decision: confirm it, reject it or take the attempt over.",
      ),
    );
  }

  if (journal.proposal?.state === 'pending') {
    return refusal(
      'proposal-pending',
      new WorkflowError(
        'WORKFLOW_POSITION_INVALID',
        "The agent's result is being applied; wait for it, then decide on the step.",
      ),
    );
  }

  if (journal.returnRequest?.state === 'requested') {
    return refusal(
      'return-requested',
      new WorkflowError(
        'WORKFLOW_POSITION_INVALID',
        'A return of this attempt is waiting to apply; it cannot be interrupted.',
      ),
    );
  }

  return undefined;
}

/**
 * The attempt's work from its journal and the Specification's ledger (Git-free): `undefined` when the
 * Specification is not available in the attempt's checkout.
 */
export async function readInterruptionWork(
  dependencies: Pick<AgentAttemptDependencies, 'ledger' | 'specification'>,
  journal: AgentAttemptJournal,
): Promise<InterruptionWork | undefined> {
  const specification = await dependencies.specification(
    journal.workspaceId,
    journal.subject.specId,
  );
  if (specification === undefined) {
    return undefined;
  }

  const entries = await dependencies.ledger(journal.workspaceId, journal.subject.specId);

  return interruptionWorkOf(journal, entries, specification.directory);
}

function assertRequest(input: InterruptAgentAttemptInput): void {
  assertOwner(input.actor, 'interrupts an agent attempt');
  if (!UUID.test(input.requestId)) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'The request id is a UUID.');
  }

  if (input.work !== 'none' && input.work !== 'commit' && !isSecuredWorkDisposition(input.work)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Say what happens to the work: none, commit, set-aside or discard.',
    );
  }

  if (input.work === 'discard' && input.confirmDestructive !== true) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      "Discarding the agent's work removes its files from the checkout; confirm it (`--yes`).",
    );
  }

  if (!SHA256.test(input.interruptsDigest)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Name the attempt you interrupt: its digest as shown (`interrupt.digest`, 64 hex digits).',
    );
  }
}

/**
 * Rows 2–15 in the section, then the decision recorded `interrupting`. Returns the journal as
 * recorded.
 */
async function judgeAndRecord(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  input: InterruptAgentAttemptInput,
  journal: AgentAttemptJournal,
  requestDigest: string,
): Promise<AgentAttemptJournal> {
  const { workflow } = dependencies;
  const loaded = loadSubject(workflow.catalogue, snapshot, input.subject);
  const active = activeAttempt(loaded.run);
  if (active?.step !== input.step || active.attempt !== input.attempt) {
    mismatch(`${named(input)} is not the active attempt${ofSubject(input.subject)} any more.`);
  }

  const wait = await workflow.holds.attemptCommit?.(input.subject.specId);
  if (wait !== undefined) {
    throw attemptCommitRequired(wait);
  }

  const refused = await interruptJournalRefusal(dependencies, journal);
  if (refused !== undefined) {
    throw refused.error;
  }

  // Whatever happens to the agent's work, SpecFlow's records are committed.
  await assertNoGitOperation(dependencies, journal.workspaceId, 'The attempt was not interrupted');

  await dependencies.admission(undefined).admitWrite({ specId: input.subject.specId });
  const work = await readInterruptionWork(dependencies, journal);
  if (work === undefined) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The Specification "${input.subject.specId}" is not available in the agent's checkout; nothing was written.`,
    );
  }

  if (work.ledger.length > AGENT_DIRTY_PATHS_MAX) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The attempt wrote more files than an interrupt can record (${String(work.ledger.length)}); nothing was written. Take the attempt over instead.`,
    );
  }

  if (input.interruptsDigest !== interruptsDigestOf(journal, work)) {
    throw new WorkflowError(
      'WORKFLOW_CONFIRMATION_CHANGED',
      `The attempt ${named(input)} changed since you were shown it. Read it again and interrupt what you see.`,
    );
  }

  const facts = await dependencies.boundary.facts(journal.workspaceId);
  // With Git off nothing of the checkout is the agent's to commit: only the ledger part counts.
  const declared: readonly AgentDeclaredPath[] =
    facts === undefined ? [] : verifyInterruptionWork(facts, journal, work);
  const hasWork = hasInterruptionWork({ documents: work.documents, declared });
  if (hasWork !== (input.work !== 'none')) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      hasWork
        ? 'The attempt left work; say what happens to it: commit it as work in progress, set it aside or discard it.'
        : 'The attempt left no work to commit; interrupt it with `work: none`.',
    );
  }

  if (isSecuredWorkDisposition(input.work)) {
    await assertWorkSecurable(dependencies, journal.workspaceId, declared);
  }

  const interrupting: AgentAttemptJournal = {
    ...journal,
    interruption: {
      state: 'interrupting',
      work: input.work,
      stepTitle: findStep(loaded.definition, input.step)?.title ?? input.step,
      invocationId: journal.turns.at(-1)!.invocationId,
      judged: { declared, ledger: work.ledger },
      digest: input.interruptsDigest,
      undelivered: pendingAgentOwnerMessages(journal).map((message) => message.messageId),
      decision: { requestDigest, actor: input.actor, at: isoNow(workflow), by: 'owner' },
    },
  };
  await dependencies.journal.publish(interrupting);

  return interrupting;
}

/**
 * The last Turn is still the one the interrupt was judged with: a later Turn would widen what the
 * attempt commit selects. The lock-out makes a mismatch impossible; one found is corrupt state,
 * nothing is committed and the hold stays.
 */
function assertJudgedTurn(journal: AgentAttemptJournal): void {
  if (journal.turns.at(-1)!.invocationId !== journal.interruption!.invocationId) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The interrupted attempt ${named(journal)} has a Turn after the interrupt was recorded; nothing was committed. The operator must inspect its journal.`,
    );
  }
}

/**
 * Phases 3 and 4 of a recorded `interrupting` decision, in the caller's section: the run change
 * (unless an earlier run wrote it) as the attempt's own write, then `interrupted` with the attempt
 * commit pending. Returns the position now.
 */
async function complete(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  interrupting: AgentAttemptJournal,
): Promise<RunPosition> {
  assertJudgedTurn(interrupting);
  const { workflow } = dependencies;
  const interruption = interrupting.interruption!;
  const loaded = loadSubject(workflow.catalogue, snapshot, interrupting.subject);
  const record = loaded.run.attempts.find(
    (entry) => agentAttemptBindingOf(entry)?.attemptId === interrupting.operationId,
  );
  let position = loaded.run.position;
  let ending = interrupting;
  if (record?.outcome === undefined) {
    const decision = decide(loaded.definition, loaded.run, {
      kind: 'interrupt',
      at: interruption.decision.at,
      step: interrupting.step,
      attempt: interrupting.attempt,
    });
    const set = new ExecutionWorkingSet(snapshot, workflow.catalogue);
    set.setRun(interrupting.subject, decision.nextRun);
    const store = dependencies.attributedStore(interruption.invocationId);
    ending = await leaveTaskChangeAsNote(dependencies, store, interrupting);
    await store.apply(interrupting.subject.specId, {
      ...set.change(),
      summary: `interrupt step ${interrupting.step}${ofSubject(interrupting.subject)} (attempt ${String(interrupting.attempt)})`,
    });
    position = decision.nextRun.position;
  } else if (record.outcome.kind !== 'interrupted') {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The attempt ${named(interrupting)} ended "${record.outcome.kind}" while its interrupt was being recorded; nothing was committed.`,
    );
  }

  await dependencies.journal.publish({
    ...ending,
    interruption: { ...interruption, state: 'interrupted' },
    postActions: isSecuredWorkDisposition(interruption.work)
      ? securePostActions(
          interrupting,
          interruption.stepTitle,
          interruption.judged.declared,
          { interrupted: { work: interruption.work, by: 'owner' } },
          interruption.decision.at,
          interruption.work,
        )
      : [
          {
            kind: 'attempt-commit',
            operationId: agentPostActionId(interrupting.operationId, 'attempt-commit'),
            stepTitle: interruption.stepTitle,
            state: 'pending',
            declared: interruption.judged.declared,
            interrupted: {
              ...(interruption.work === 'commit' ? { work: 'commit' as const } : {}),
              by: 'owner',
            },
          },
        ],
  });

  return position;
}

/**
 * The owner's **interrupt** of the active agent attempt `step#attempt` (ADR 0036). The same request
 * id again completes an interrupt a crash cut short, or replays a finished one (its commit runs if
 * still pending); another request on an interrupted attempt is `WORKFLOW_ATTEMPT_MISMATCH`.
 */
export async function interruptAgentAttempt(
  dependencies: AgentAttemptDependencies,
  input: InterruptAgentAttemptInput,
): Promise<InterruptAgentAttemptResult> {
  assertRequest(input);
  const { workflow } = dependencies;
  const operation = workflow.operation ?? ((work) => work());
  const requestDigest = interruptRequestDigest(input);

  return operation(async () => {
    const decided = await workflow.serialize(async () => {
      const snapshot = await workflow.store.read(input.subject.specId);
      const found = await attemptOf(dependencies, snapshot, input);
      if (!found) {
        mismatch(`${named(input)} is not an agent attempt${ofSubject(input.subject)}.`);
      }

      const { journal } = found;
      const interruption = journal.interruption;
      if (interruption !== undefined) {
        if (interruption.decision.requestDigest !== requestDigest) {
          mismatch(
            interruption.state === 'interrupted'
              ? `${named(input)} was interrupted already by another request.`
              : `${named(input)} is being interrupted by another request; repeat that request to complete it.`,
          );
        }

        if (interruption.state === 'interrupted') {
          assertJudgedTurn(journal);

          return {
            journal,
            position: loadSubject(workflow.catalogue, snapshot, input.subject).run.position,
            replayed: true as const,
          };
        }

        await dependencies.admission(undefined).admitWrite({ specId: input.subject.specId });

        return { journal, position: await complete(dependencies, snapshot, journal) };
      }

      const interrupting = await judgeAndRecord(
        dependencies,
        snapshot,
        input,
        journal,
        requestDigest,
      );

      return {
        journal: interrupting,
        position: await complete(dependencies, snapshot, interrupting),
      };
    });
    const postActions = await runAgentPostActions(dependencies, decided.journal.operationId);

    return {
      subject: input.subject,
      interrupted: {
        attemptId: decided.journal.operationId,
        step: input.step,
        attempt: input.attempt,
      },
      position: decided.position,
      postActions,
      ...('replayed' in decided ? { replayed: true as const } : {}),
    };
  });
}

/**
 * Startup recovery of an interrupt (ADR 0036): an `interrupting` record is completed (the run change
 * unless written, then `interrupted`), and the pending commit of an `interrupted` one runs, both only
 * once the last Turn is re-checked to be the one the interrupt was judged with. A failed commit waits
 * for the owner's retry. `undefined` for a journal with no interruption.
 */
export async function recoverInterruption(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<readonly PostActionResult[] | undefined> {
  if (journal.interruption === undefined) {
    return undefined;
  }

  assertJudgedTurn(journal);
  if (journal.interruption.state === 'interrupting') {
    const { workflow } = dependencies;
    await workflow.serialize(async () => {
      const current = await dependencies.journal.read(journal.operationId);
      if (current?.interruption?.state !== 'interrupting') {
        return;
      }

      const snapshot = await workflow.store.read(current.subject.specId);
      await dependencies.admission(undefined).admitWrite({ specId: current.subject.specId });
      await complete(dependencies, snapshot, current);
    });
  }

  return runAgentPostActions(dependencies, journal.operationId);
}
