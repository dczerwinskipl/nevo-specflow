import { isDeepStrictEqual } from 'node:util';

import { findStep, type RunPosition } from '@nevo/workflow';

import {
  WorkspaceExecutionError,
  type WorkspaceExecutionIntent,
  type WorkspaceExecutionReceipt,
} from '../../../execution/model';
import type { OwnedExecutionClaim } from '../../../specs/durable';
import { SpecificationBusyError, WorkflowError } from '../../errors';
import { planFinish, type FinishStepResult } from '../../operations/finish';
import { isoNow, loadSubject } from '../../operations/loaded-execution';
import type { PostActionResult } from '../../operations/post-actions';
import {
  planReturn,
  readReturnNotes,
  withReturnCommitted,
  type ReturnToStepInput,
} from '../../operations/return';
import { agentAttemptBindingOf } from '../../state/model';
import { ownOperationIds, type ExecutionSnapshot, type WorkflowStore } from '../../state/store';
import { assertAgentFinishAttribution, type AttributionFacts } from '../boundary';
import type { AgentAttemptDependencies } from '../dependencies';
import { isSpecFlowRecord } from '../history/records';
import {
  agentPostActionId,
  RETURN_REQUESTED_CODE,
  type AgentAttemptJournal,
  type AgentDeclaredPath,
  type AgentJudgedSuspension,
  type AgentRefusal,
  type AgentSuspendedCommit,
  type AgentTurnBinding,
} from '../journal/model';
import { attemptInvocations, selectAttemptLedgerEntries } from './attempt-commit/selection';
import { agentRefusalOf } from './refusal';

export { agentRefusalOf } from './refusal';
import { runAgentPostActions } from './post-actions';
import { recordReportedModel } from './reported-model';
import { delegatedWorkOf } from '../../definitions/delegated-work';
import { leaveTaskChangeAsNote } from '../task-change/leave-note';
import { assertWorkSecurable, securePostActions } from '../work-snapshot/decide';

export interface FinalizeAgentAttemptInput {
  /** The attempt's `attemptId` (its binding on the attempt record). */
  readonly attemptId: string;
  /** The ended Turn's execution claim, as the Runtime admitted it; a Turn of this attempt. */
  readonly intent: WorkspaceExecutionIntent;
  /** The native-result receipt: the Turn's process is proven stopped. */
  readonly receipt: WorkspaceExecutionReceipt;
  /** The model the provider said the Turn ran on, recorded with the attempt; absent: it said none. */
  readonly reportedModel?: string;
}

/**
 * What the finalize did with the attempt (the same answer when it is run again):
 *
 * - `finished`: the proposal is published as the attempt's finish; `finish` is the finish result
 *   when this call planned it (absent when an earlier call published it), `postActions` what the
 *   post actions this call ran reported;
 * - `refused`: the re-validation refused the proposal (or the owner's return, `of: return`); the
 *   claim is settled and the attempt stays active with the refusal recorded;
 * - `returned`: the owner's recorded return request ended the attempt `returned`;
 * - `turn-ended`: the Turn ended without a proposal to publish; the attempt stays active;
 * - `awaiting-confirmation`: the proposal takes a decision only the owner takes (D17): it is
 *   published as the attempt's end, and the run waits at its transition for the owner's Confirm or
 *   Reject (`confirmAgentResult`, `rejectAgentResult`); the attempt commit runs now as for a
 *   finished attempt (`postActions`), so the owner decides on committed work.
 * - `held`: the proposal suspends the step (an escalating transition) while the attempt has
 *   uncommitted work and the transition does not delegate committing it: nothing is published or
 *   committed; the attempt stays open with its proposal held for the owner's Confirm or Reject
 *   (`suspension/decide.ts`, #328 S3a), and its paths are held meanwhile.
 */
export type FinalizeAgentAttemptResult =
  | {
      readonly kind: 'finished';
      readonly transition: string;
      readonly finish?: FinishStepResult;
      readonly postActions: readonly PostActionResult[];
    }
  | {
      readonly kind: 'awaiting-confirmation';
      readonly transition: string;
      readonly finish?: FinishStepResult;
      readonly postActions: readonly PostActionResult[];
    }
  | { readonly kind: 'held'; readonly transition: string }
  | { readonly kind: 'refused'; readonly of: 'proposal' | 'return'; readonly refusal: AgentRefusal }
  | {
      readonly kind: 'returned';
      readonly position?: RunPosition;
      /** What the owner's commit of the return reported; absent for a replay. */
      readonly postActions?: readonly PostActionResult[];
    }
  | { readonly kind: 'turn-ended' };

export type { FinalizeBoundary } from './ports';

type SectionOutcome =
  | Exclude<FinalizeAgentAttemptResult, { kind: 'finished' | 'awaiting-confirmation' }>
  | (Extract<FinalizeAgentAttemptResult, { kind: 'returned' }> & {
      /** The owner's return this section applied. */
      readonly applied: { readonly request: ReturnToStepInput; readonly operationIds: string[] };
    })
  | Omit<Extract<FinalizeAgentAttemptResult, { kind: 'finished' }>, 'postActions'>
  | Omit<Extract<FinalizeAgentAttemptResult, { kind: 'awaiting-confirmation' }>, 'postActions'>;

function mismatch(message: string): never {
  throw new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', message);
}

function corrupt(message: string): never {
  throw new WorkflowError('WORKFLOW_STATE_CORRUPT', message);
}

/**
 * The refusal a pending proposal gets when the owner's return request was judged in its place: the
 * owner's decision wins, so the proposal is not applied; the agent may propose again in a later Turn
 * if the return was refused. A journal-only code, not a workflow error code.
 */
export const RETURN_REQUESTED_REFUSAL: AgentRefusal = {
  code: RETURN_REQUESTED_CODE,
  message: 'The owner returned the step during the Turn; the proposal was not applied.',
};

/**
 * Finalize the agent attempt once a Turn of it ended and its process is proven stopped (D12): one
 * project control-lock section ({@link AgentAttemptDependencies.workflow}`.serialize`, taken once)
 * publishes the step state and then settles the Turn's execution claim, through lock-held forms that
 * never take the lock again; the post actions run only after the section released it.
 *
 * Inside the section, admitted under the `finalize` form of the Turn's own claim (A1: any unsettled
 * phase, `unknown` included, and only here):
 *
 * 1. the step state: the owner's recorded return request ends the attempt `returned` (A2), else the
 *    pending proposal is re-validated with exactly its recorded actor and input and published as the
 *    attempt's finish (a re-validation refusal publishes nothing and is recorded on the proposal);
 *    what the finish was judged on (the declared paths' hashes) is journaled before that
 *    publication, so a replay takes the judgement, never the checkout as it is by then;
 * 2. the attempt's journal: the outcome, the Turn's settlement time and dirty set, and the pending
 *    post actions (A6);
 * 3. the claim settlement with the native-result receipt.
 *
 * The store change is always published before the claim settles; they are two durable publications,
 * and while the claim is unsettled no other writer is admitted. Running the same finalize again (a
 * restart, a reconcile with the same native-stop evidence) is the recovery: a published finish
 * replays (same request digest, nothing applied twice), a recorded journal is not written again, the
 * settlement repeats idempotently, and pending post actions resume.
 */
export async function finalizeAgentAttempt(
  dependencies: AgentAttemptDependencies,
  request: FinalizeAgentAttemptInput,
): Promise<FinalizeAgentAttemptResult> {
  const { workflow } = dependencies;
  const operation = workflow.operation ?? ((work) => work());

  return operation(async () => {
    const outcome = await workflow.serialize(() => finalizeInSection(dependencies, request));
    await dependencies.finalize.faults?.('post-actions-pending');
    const postActions = await runAgentPostActions(dependencies, request.attemptId);
    if ('applied' in outcome) {
      // The attempt has no commit of its own. Its state files are the owner's change, as those of a
      // return that applies at once: left uncommitted they would refuse every later agent start.
      const { applied, ...returned } = outcome;

      return withReturnCommitted(workflow, applied.request, returned, applied.operationIds);
    }

    return outcome.kind === 'finished' || outcome.kind === 'awaiting-confirmation'
      ? { ...outcome, postActions }
      : outcome;
  });
}

async function finalizeInSection(
  dependencies: AgentAttemptDependencies,
  request: FinalizeAgentAttemptInput,
): Promise<SectionOutcome> {
  const { intent, receipt } = request;
  const { finalize } = dependencies;
  const journal = await dependencies.journal.read(request.attemptId);
  if (!journal) {
    // Its record was removed while the agent worked: the receipt still proves that its process ended,
    // so its claim must not hold the checkout for ever. Nothing is published; the owner takes over.
    const held = await finalize.claim(intent.operationId);
    if (!held || intent.attempt?.attemptId !== request.attemptId) {
      mismatch('No agent attempt has this id.');
    }

    await assertNoOpenTurnWrites(dependencies, intent.operationId);
    await finalize.settleClaim(intent, receipt, { workspaceId: held.workspace.workspaceId });

    return { kind: 'turn-ended' };
  }

  const index = journal.turns.findIndex((turn) => turn.invocationId === intent.operationId);
  if (
    index < 0 ||
    (intent.attempt !== undefined && intent.attempt.attemptId !== journal.operationId)
  ) {
    mismatch('The execution claim is not one of a Turn of this agent attempt.');
  }

  const claim = await finalize.claim(intent.operationId);
  const phase = claim?.phase;
  // A replay of a Turn finalized and settled with this receipt: the claim admits nothing any more,
  // and nothing is written; the recorded outcome is returned and the post actions resume.
  if (
    phase === 'settled' &&
    journal.turns[index]!.finalizedAt !== undefined &&
    isDeepStrictEqual(claim?.settlement, { kind: 'native-result', receipt })
  ) {
    return recordedOutcome(journal);
  }

  const owned: OwnedExecutionClaim = { operationId: intent.operationId, form: 'finalize' };
  await dependencies.admission(owned).admitWrite({ specId: journal.subject.specId });
  // Only a claim whose Turn was dispatched has a native result to settle with: refused before the
  // step state is published, so nothing is published that the settlement would then refuse.
  if (phase === undefined) {
    throw new WorkspaceExecutionError(
      'EXECUTION_RECOVERY_REQUIRED',
      'Execution admission is missing.',
    );
  }

  if (phase === 'admitted') {
    throw new WorkspaceExecutionError(
      'EXECUTION_CONFLICT',
      'Undispatched execution cannot have a native result.',
    );
  }

  if (
    phase === 'settled' &&
    !isDeepStrictEqual(claim?.settlement, { kind: 'native-result', receipt })
  ) {
    throw new WorkspaceExecutionError(
      'EXECUTION_CONFLICT',
      'Settled execution receipt cannot change.',
    );
  }

  // Only the attempt's current Turn can still be unsettled: a Turn is bound once the one before it
  // settled. An earlier Turn's finalize is a replay; it publishes nothing.
  const turn = journal.turns[index]!;
  const current = index === journal.turns.length - 1 && turn.finalizedAt === undefined;
  let next = journal;
  let outcome: SectionOutcome = recordedOutcome(journal);
  if (current) {
    await assertNoOpenTurnWrites(dependencies, intent.operationId);
    if (request.reportedModel !== undefined) {
      await recordReportedModel(
        dependencies,
        finalize.store(owned),
        journal,
        request.reportedModel,
      );
    }

    ({ journal: next, outcome } = await publishStep(dependencies, journal, owned));
    next = await withTurnSettled(dependencies, next, turn);
  }

  if (!isDeepStrictEqual(next, journal)) {
    await dependencies.journal.publish(next);
  }

  await finalize.faults?.('attempt-recorded');
  await finalize.settleClaim(intent, receipt, {
    workspaceId: journal.workspaceId,
    specId: journal.subject.specId,
  });
  await finalize.faults?.('claim-settled');

  return outcome;
}

/**
 * A document write of the Turn that is still writing (a broker write that outlived the Turn's
 * capability) refuses the finalize before anything is published: the claim stays held and the same
 * finalize, run once that write finished or was recovered, publishes the complete step and dirty set.
 */
async function assertNoOpenTurnWrites(
  dependencies: AgentAttemptDependencies,
  invocationId: string,
): Promise<void> {
  const open = await dependencies.finalize.openWrites(invocationId);
  if (open.length > 0) {
    throw new SpecificationBusyError(
      `A document change of this agent Turn is still being written (${open.join(', ')}); ` +
        'the Turn is finalized once it has finished or was recovered.',
      { cause: 'write-in-progress' },
    );
  }
}

/** What an earlier finalize recorded for the attempt. */
function recordedOutcome(journal: AgentAttemptJournal): SectionOutcome {
  if (journal.returnRequest?.state === 'applied') {
    return { kind: 'returned' };
  }

  if (journal.proposal?.state === 'held') {
    return { kind: 'held', transition: journal.proposal.transition };
  }

  if (journal.proposal?.state === 'finalized') {
    // What the finalize did, whatever the owner decided since.
    return journal.confirmation !== undefined
      ? { kind: 'awaiting-confirmation', transition: journal.proposal.transition }
      : { kind: 'finished', transition: journal.proposal.transition };
  }

  if (journal.returnRequest?.state === 'refused' && journal.returnRequest.refusal) {
    return { kind: 'refused', of: 'return', refusal: journal.returnRequest.refusal };
  }

  if (journal.proposal?.state === 'refused' && journal.proposal.refusal) {
    return { kind: 'refused', of: 'proposal', refusal: journal.proposal.refusal };
  }

  return { kind: 'turn-ended' };
}

/** The ended Turn's settlement time and the checkout's dirty set now (data for the next Turn). */
async function withTurnSettled(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  turn: AgentTurnBinding,
): Promise<AgentAttemptJournal> {
  const at = isoNow(dependencies.workflow);
  const facts = await dependencies.finalize.dirtySet(journal.workspaceId);
  const turns = journal.turns.map((entry) =>
    entry.invocationId === turn.invocationId ? { ...entry, finalizedAt: at } : entry,
  );

  return {
    ...journal,
    turns,
    ...(facts !== undefined
      ? {
          dirtySet: {
            invocationId: turn.invocationId,
            recordedAt: at,
            paths: facts.paths,
            ...(facts.truncated ? { truncated: true as const } : {}),
          },
        }
      : {}),
  };
}

interface PublishedStep {
  readonly journal: AgentAttemptJournal;
  readonly outcome: SectionOutcome;
}

/** Step 1 of the section: the store change of the attempt's outcome, if it has one to publish. */
async function publishStep(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  owned: OwnedExecutionClaim,
): Promise<PublishedStep> {
  const store = dependencies.finalize.store(owned);
  const snapshot = await store.read(journal.subject.specId);
  const returnRequest = journal.returnRequest;
  if (returnRequest?.state === 'requested') {
    return publishReturn(dependencies, store, snapshot, journal);
  }

  const proposal = journal.proposal;
  if (proposal?.state !== 'pending') {
    // Nothing new to publish: a finalized or held attempt replays, any other Turn ended without a
    // proposal.
    return {
      journal,
      outcome:
        proposal?.state === 'finalized' || proposal?.state === 'held'
          ? recordedOutcome(journal)
          : { kind: 'turn-ended' },
    };
  }

  // A pending proposal is always the current Turn's: an earlier Turn's was finalized at its end.
  if (proposal.invocationId !== owned.operationId) {
    corrupt('A pending agent proposal belongs to an earlier Turn of the attempt.');
  }

  const { workflow } = dependencies;
  // A change that became a note stays one when the finish is refused after that.
  let { taskChanges } = journal;
  try {
    const plan = await planFinish(
      workflow,
      snapshot,
      {
        subject: journal.subject,
        step: journal.step,
        attempt: journal.attempt,
        input: proposal.input,
        actor: proposal.actor,
      },
      { agentProposal: true, taskHolds: proposal.taskHolds },
    );
    // The checkout as the ended Turn left it must still be attributable as declared (B3, B6); the
    // declared paths' hashes as judged now are what the attempt commit takes (D15). They are
    // recorded in the attempt's journal BEFORE the step state is published, in this section, and a
    // recorded judgement is final: a finalize run again (a crash after the record, whether or not
    // the step state was published by then) takes exactly those hashes, never the checkout as it is
    // by then, so an edit made since is never attributed to the agent (the commit refuses it).
    // A suspension's decision on the work (held for the owner, or the delegated disposition) is
    // judged on the same checkout and recorded with it, so a finalize run again never decides it
    // again on the checkout as it is by then.
    let judged = journal;
    let declared: readonly AgentDeclaredPath[];
    let suspension: AgentJudgedSuspension | undefined;
    if (proposal.judged !== undefined) {
      declared = proposal.judged.declared;
      suspension =
        proposal.judged.suspension ??
        (await suspensionOf(dependencies, journal, snapshot, plan.result.transition, declared));
    } else if (plan.kind !== 'replayed') {
      const facts = await assertAgentFinishAttribution(
        dependencies,
        journal.workspaceId,
        proposal.changes,
      );
      declared = declaredPathsOf(proposal.changes?.paths ?? [], facts);
      // A suspension with uncommitted work the definition does not let the agent commit waits for
      // the owner inside the open attempt (#328 S3a): judged, held, nothing published or committed.
      suspension = await suspensionOf(
        dependencies,
        journal,
        snapshot,
        plan.result.transition,
        declared,
      );
      judged = {
        ...journal,
        proposal: {
          ...proposal,
          judged: { declared, ...(suspension !== undefined ? { suspension } : {}) },
        },
      };
      await dependencies.journal.publish(judged);
      await dependencies.finalize.faults?.('judged-recorded');
    } else {
      declared = unjudged(proposal.changes?.paths ?? []);
      suspension = await suspensionOf(
        dependencies,
        journal,
        snapshot,
        plan.result.transition,
        declared,
      );
    }

    // A published finish of this proposal was judged on the same recorded work, so it was held then
    // too and never published by a finalize (a Confirm publishes it, recording the decision). A
    // replay that would be held is a state no finalize writes: refused, not labelled by a guess.
    if (plan.kind === 'replayed' && suspension?.kind === 'held') {
      throw new WorkflowError(
        'WORKFLOW_STATE_CORRUPT',
        `The finish of ${journal.step}#${String(journal.attempt)} was published although its suspension waits for the owner.`,
      );
    }

    if (plan.kind !== 'replayed') {
      judged = await leaveTaskChangeAsNote(dependencies, store, judged);
      ({ taskChanges } = judged);
    }

    if (suspension?.kind === 'held') {
      return {
        journal: {
          ...judged,
          proposal: { ...judged.proposal!, state: 'held' },
          suspension: {
            state: 'held',
            stepTitle: plan.stepTitle,
            heldAt: isoNow(dependencies.workflow),
          },
        },
        outcome: { kind: 'held', transition: plan.result.transition },
      };
    }

    // A replay publishes the pending store journal a crash left, if any (as a repeated finish does).
    await store.apply(journal.subject.specId, plan.kind === 'replayed' ? {} : plan.change);
    await dependencies.finalize.faults?.('step-published');
    const finalized = judged.proposal!;
    // D17: a decision only the owner takes waits for the owner. The attempt commit runs now all the
    // same (owner decision 2026-11-21: commit at finish), so whatever the owner decides, nothing of
    // the agent's work is left uncommitted; Confirm only applies the transition, as the owner.
    const awaiting = plan.result.position.state === 'awaiting-confirmation';
    const suspended: AgentSuspendedCommit | undefined =
      suspension === undefined
        ? undefined
        : suspension.work === undefined
          ? {}
          : { work: suspension.work, by: 'definition' };

    return {
      journal: {
        ...judged,
        proposal: { ...finalized, state: 'finalized' },
        ...(awaiting ? { confirmation: { state: 'pending' as const } } : {}),
        postActions:
          suspension?.work !== undefined && suspension.work !== 'commit'
            ? // A delegated set-aside or discard: secured and cleaned, then SpecFlow's records committed.
              securePostActions(
                judged,
                plan.stepTitle,
                declared,
                { suspended: suspended! },
                isoNow(dependencies.workflow),
                suspension.work,
              )
            : [
                {
                  kind: 'attempt-commit',
                  operationId: agentPostActionId(journal.operationId, 'attempt-commit'),
                  stepTitle: plan.stepTitle,
                  state: 'pending',
                  declared,
                  ...(suspended !== undefined ? { suspended } : {}),
                },
              ],
      },
      outcome: {
        kind: awaiting ? ('awaiting-confirmation' as const) : ('finished' as const),
        transition: plan.result.transition,
        finish: plan.result,
      },
    };
  } catch (error) {
    const refusal = agentRefusalOf(error);
    if (!refusal) {
      throw error;
    }

    return {
      journal: {
        ...journal,
        ...(taskChanges ? { taskChanges } : {}),
        proposal: { ...proposal, state: 'refused', refusal },
      },
      outcome: { kind: 'refused', of: 'proposal', refusal },
    };
  }
}

/**
 * What an escalating proposal (a suspension of a Task's step, #328) does with the attempt's work;
 * `undefined` for any other proposal:
 *
 * - `held`: the attempt has uncommitted work (declared files, or documents SpecFlow wrote for its
 *   Turns) and the transition does not delegate a disposition of it (`delegatedWorkOf`: the agent's
 *   `--work` if delegated, else the set's only one of commit and set-aside; discard never
 *   implicitly), or a delegated set-aside or discard fails its check: the owner decides (Confirm,
 *   starting from the agent's proposal, or Reject, which continues the attempt);
 * - `publish`: no work to decide on (only SpecFlow's own records, or Git off: nothing is
 *   committed), or the definition delegated the disposition (`work`): published now, its commit
 *   labelled suspended, after the work is secured for a delegated set-aside or discard. With no file
 *   of the agent's to secure (only documents SpecFlow wrote for its Turns) there is nothing to set
 *   aside: the documents are committed, as with a delegated commit, and nobody decides more.
 */
async function suspensionOf(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  snapshot: ExecutionSnapshot,
  transitionId: string,
  declared: readonly AgentDeclaredPath[],
): Promise<AgentJudgedSuspension | undefined> {
  if (journal.subject.kind !== 'task') {
    return undefined;
  }

  const definition = loadSubject(
    dependencies.workflow.catalogue,
    snapshot,
    journal.subject,
  ).definition;
  const transition = findStep(definition, journal.step)?.transitions.find(
    (candidate) => candidate.id === transitionId,
  );
  if (!transition?.annotations.escalate) {
    return undefined;
  }

  // With Git off nothing is ever committed: there is no disposition to decide.
  const gitOn = (await dependencies.finalize.dirtySet(journal.workspaceId)) !== undefined;
  const work = gitOn && (declared.length > 0 || (await hasDocumentWork(dependencies, journal)));
  if (!work) {
    return { kind: 'publish' };
  }

  const applies = delegatedWorkOf(transition.annotations.work?.delegated, journal.proposal?.work);
  if (applies === undefined) {
    return { kind: 'held' };
  }

  if (applies === 'commit' || (applies === 'set-aside' && declared.length === 0)) {
    return { kind: 'publish', work: 'commit' };
  }

  // Checked as the owner's set-aside or discard is: a check that fails never refuses the agent's
  // finish, the suspension is held and the owner's Confirm shows why it cannot be applied now.
  try {
    await assertWorkSecurable(dependencies, journal.workspaceId, declared);
  } catch (error) {
    if (error instanceof WorkflowError) {
      return { kind: 'held' };
    }

    throw error;
  }

  return { kind: 'publish', work: applies };
}

/**
 * Whether SpecFlow wrote documents for the attempt's Turns that are still uncommitted (its ledger
 * entries, mixed ones included, other than SpecFlow's own records: the run state and notes are
 * always committed with the escalation). A Specification SpecFlow cannot read counts every entry.
 */
async function hasDocumentWork(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<boolean> {
  const { workspaceId, subject } = journal;
  const selected = selectAttemptLedgerEntries(
    await dependencies.ledger(workspaceId, subject.specId),
    attemptInvocations(journal),
  );
  const specification = await dependencies.specification(workspaceId, subject.specId);

  return [...selected.paths, ...selected.mixed].some(
    (path) => specification === undefined || !isSpecFlowRecord(path, specification.directory),
  );
}

/**
 * A replay whose judgement was never recorded (it cannot be: the record precedes the publication):
 * every declared path `oversize`, so the attempt commit refuses them rather than guess.
 */
function unjudged(paths: readonly string[]): readonly AgentDeclaredPath[] {
  return paths.map((path) => ({ path, sha256: null, oversize: true as const }));
}

/**
 * The declared paths with their content hashes in `facts` (the checkout as the finish was judged);
 * none with Git off (nothing is committed then). A declared path the facts do not name or cannot
 * hash is recorded `oversize`: the attempt commit refuses it rather than guess what the agent wrote.
 */
function declaredPathsOf(
  paths: readonly string[],
  facts: AttributionFacts | undefined,
): readonly AgentDeclaredPath[] {
  if (facts === undefined) {
    return [];
  }

  const byPath = new Map(facts.paths.map((fact) => [fact.path, fact]));

  return paths.map((path) => {
    const fact = byPath.get(path);

    return fact === undefined || fact.oversize
      ? { path, sha256: null, oversize: true as const }
      : { path, sha256: fact.sha256 };
  });
}

/** The journal with its pending proposal, if any, refused because the owner's return was judged. */
function withoutPendingProposal(journal: AgentAttemptJournal): AgentAttemptJournal {
  return journal.proposal?.state === 'pending'
    ? {
        ...journal,
        proposal: { ...journal.proposal, state: 'refused', refusal: RETURN_REQUESTED_REFUSAL },
      }
    : journal;
}

/**
 * The owner's return request (A2), applied now that the Turn is proven stopped: the attempt ends
 * `returned`. An attempt that already ended `returned` is a replay (a crash after this publication).
 */
async function publishReturn(
  dependencies: AgentAttemptDependencies,
  store: WorkflowStore,
  snapshot: ExecutionSnapshot,
  journal: AgentAttemptJournal,
): Promise<PublishedStep> {
  const request = journal.returnRequest!;
  const { workflow } = dependencies;
  const record = loadSubject(workflow.catalogue, snapshot, journal.subject).run.attempts.find(
    (attempt) => agentAttemptBindingOf(attempt)?.attemptId === journal.operationId,
  );
  if (record?.step !== journal.step || record.attempt !== journal.attempt) {
    corrupt('The run has no attempt of this agent attempt journal.');
  }

  const applied = (current: AgentAttemptJournal): AgentAttemptJournal => ({
    ...withoutPendingProposal(current),
    returnRequest: { ...request, state: 'applied' },
  });
  if (record.outcome?.kind === 'returned') {
    await store.apply(journal.subject.specId, {});

    return { journal: applied(journal), outcome: { kind: 'returned' } };
  }

  let current = journal;
  try {
    if (record.outcome !== undefined) {
      mismatch(`The attempt ${journal.step}#${String(journal.attempt)} has ended already.`);
    }

    const returning = {
      subject: journal.subject,
      step: request.step,
      ...(request.feedback !== undefined ? { feedback: request.feedback } : {}),
      actor: request.actor,
    };
    const plan = planReturn(
      workflow,
      snapshot,
      returning,
      await readReturnNotes(workflow, snapshot, returning),
    );
    current = await leaveTaskChangeAsNote(dependencies, store, journal);
    const change = await store.apply(journal.subject.specId, plan.change);
    await dependencies.finalize.faults?.('step-published');

    return {
      journal: applied(current),
      outcome: {
        kind: 'returned',
        position: plan.result.position,
        applied: { request: returning, operationIds: ownOperationIds(change) },
      },
    };
  } catch (error) {
    const refusal = agentRefusalOf(error);
    if (!refusal) {
      throw error;
    }

    return {
      journal: {
        ...withoutPendingProposal(current),
        returnRequest: { ...request, state: 'refused', refusal },
      },
      outcome: { kind: 'refused', of: 'return', refusal },
    };
  }
}
