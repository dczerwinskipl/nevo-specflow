import { canonicalJson, findStep } from '@nevo/workflow';

import {
  AGENT_OWNER_NOTE_MAX_LENGTH,
  ERROR_DETAIL_PATHS_MAX,
} from '@nevo/specflow-contracts/documents';

import { sha256Hex } from '../../../hash';
import { WorkflowError } from '../../errors';
import { assertOwner } from '../../operations/actors';
import { planFinish, type FinishStepResult } from '../../operations/finish';
import { isoNow, loadSubject } from '../../operations/loaded-execution';
import type { PostActionResult } from '../../operations/post-actions';
import {
  agentAttemptBindingOf,
  type AttemptRecord,
  type OwnerActor,
  type WorkflowSubject,
} from '../../state/model';
import type { ExecutionSnapshot } from '../../state/store';
import { assertNoGitOperation } from '../boundary/git-operation';
import type { AgentAttemptDependencies } from '../dependencies';
import { agentRefusalOf } from '../finalize/refusal';
import {
  attemptInvocations,
  selectAttemptLedgerEntries,
} from '../finalize/attempt-commit/selection';
import { runAgentPostActions } from '../finalize/post-actions';
import {
  AGENT_OWNER_MESSAGES_MAX,
  agentPostActionId,
  isSecuredWorkDisposition,
  type AgentAttemptJournal,
} from '../journal/model';
import { assertWorkSecurable, securePostActions } from '../work-snapshot/decide';
import { heldDeclaredOf, heldSuspensionDigest, SUSPENSION_REJECTED_CODE } from './held';

/**
 * The owner's decision on a suspension held for them (#328 S3a, option H; `held.ts`). Both run in
 * one control-lock section and write only the attempt's journal before (and, for Confirm, the
 * publication of the held finish):
 *
 * - {@link confirmHeldSuspension}: re-verifies the held work (every declared file still has the
 *   content it was judged with, nothing of it is mixed with another author's change) and re-judges
 *   the finish on the state as it is now, records the decision (`confirming`), publishes the held
 *   finish as the attempt's own write (attributed to its last Turn, so the attempt commit takes it),
 *   then records it `confirmed` with the attempt commit pending, labelled work in progress
 *   (`Nevo-Outcome: suspended`, `Nevo-Work: commit`), which runs after the section. A crash after
 *   the `confirming` record is completed by the same Confirm again or by recovery
 *   ({@link recoverHeldSuspension}): a published finish replays (its request digest), so nothing is
 *   applied or committed twice, and the hold stays until the commit's own hold takes over.
 * - {@link rejectHeldSuspension}: the proposal is refused (`WORKFLOW_SUSPENSION_REJECTED`) and the
 *   owner's feedback is queued as their message for the attempt's next Turn; the attempt stays open
 *   and the same agent continues it (Continue). Nothing is published, committed, stashed or
 *   discarded; a Continue that cannot start leaves the attempt resumable as it is.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export interface HeldSuspensionDecisionInput {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
  /** Only the owner decides, from trusted Runtime/CLI context. */
  readonly actor: OwnerActor;
  readonly requestId: string;
}

export interface ConfirmHeldSuspensionInput extends HeldSuspensionDecisionInput {
  /** The held suspension's digest as shown (`heldSuspension.confirmsDigest`). */
  readonly confirmsDigest: string;
  /**
   * What happens to the agent's work (ADR 0037): `commit` as work in progress, `set-aside` or
   * `discard`: its files are secured on a private ref and cleaned from the checkout (recoverable),
   * and only SpecFlow's records and documents are committed. Absent: what the agent proposed
   * (`workflow finish --work`), else `commit`. The owner's choice is final.
   */
  readonly work?: 'commit' | 'set-aside' | 'discard';
  /** Required with `discard`: the owner confirmed it. */
  readonly confirmDestructive?: boolean;
}

export interface RejectHeldSuspensionInput extends HeldSuspensionDecisionInput {
  /** What the agent should do instead; queued as the owner's message for its next Turn. */
  readonly feedback: string;
  /**
   * The held suspension's digest as shown (`heldSuspension.confirmsDigest`): a Reject decides only
   * the suspension the owner saw, so a retried Reject never rejects a later one of the attempt.
   * Required; an optional field only because a D17 reject (`rejectAgentResult`) shares the input.
   */
  readonly rejectsDigest?: string;
}

export interface ConfirmHeldSuspensionResult {
  readonly subject: WorkflowSubject;
  readonly transition: string;
  readonly position: FinishStepResult['position'];
  readonly continuation: FinishStepResult['continuation'];
  readonly specification?: FinishStepResult['specification'];
  readonly replayed?: true;
  /** The attempt commit of the work in progress (as a finished attempt's commit reports it). */
  readonly postActions: readonly PostActionResult[];
}

export interface RejectHeldSuspensionResult {
  readonly subject: WorkflowSubject;
  readonly position: FinishStepResult['position'];
  /** The same attempt continues: Continue it (the feedback is queued for its next Turn). */
  readonly continues: { readonly step: string; readonly attempt: number };
  readonly replayed?: true;
  readonly postActions: readonly PostActionResult[];
}

function mismatch(message: string): never {
  throw new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', message);
}

/** The digest a decision records, so its retry (the same request id) replays it. */
function decisionDigest(
  kind: 'confirm-suspension' | 'reject-suspension',
  input: HeldSuspensionDecisionInput & {
    readonly feedback?: string;
    readonly rejectsDigest?: string;
    readonly work?: 'commit' | 'set-aside' | 'discard';
  },
): string {
  return sha256Hex(
    canonicalJson({
      kind,
      step: input.step,
      attempt: input.attempt,
      requestId: input.requestId,
      ...(isSecuredWorkDisposition(input.work) ? { work: input.work } : {}),
      ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
      ...(input.rejectsDigest !== undefined ? { rejectsDigest: input.rejectsDigest } : {}),
    }),
  );
}

/** The attempt record named and its journal; `undefined` when it is not an agent attempt. */
async function attemptOf(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  input: Pick<HeldSuspensionDecisionInput, 'subject' | 'step' | 'attempt'>,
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
 * Whether a Confirm or Reject of `step#attempt` is the owner's decision on a held suspension (held,
 * being confirmed, or this very request decided it already) rather than on a result held by D17.
 * Lock-free: the decision itself judges it again in its section.
 */
export async function decidesHeldSuspension(
  dependencies: AgentAttemptDependencies,
  input: HeldSuspensionDecisionInput & {
    readonly feedback?: string;
    readonly rejectsDigest?: string;
  },
  kind: 'confirm' | 'reject',
): Promise<boolean> {
  const snapshot = await dependencies.workflow.store.read(input.subject.specId);
  const found = await attemptOf(dependencies, snapshot, input).catch(() => undefined);
  const suspension = found?.journal.suspension;
  if (suspension === undefined) {
    return false;
  }

  if (suspension.state === 'held' || suspension.state === 'confirming') {
    return true;
  }

  return (
    suspension.decision?.requestDigest === decisionDigest(`${kind}-suspension`, input) &&
    suspension.state === (kind === 'confirm' ? 'confirmed' : 'rejected')
  );
}

function assertRequest(input: HeldSuspensionDecisionInput, action: string): void {
  assertOwner(input.actor, action);
  if (!UUID.test(input.requestId)) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'The request id is a UUID.');
  }
}

/** `step#attempt` of `subject`, as a refusal names it. */
function named(input: Pick<HeldSuspensionDecisionInput, 'step' | 'attempt'>): string {
  return `${input.step}#${String(input.attempt)}`;
}

/**
 * The held work as the checkout has it now: every declared file must still have the content it was
 * judged with (a removed one must still be removed), none too large to verify, and no document
 * SpecFlow wrote for the attempt may also hold another author's change. Refused
 * `WORKFLOW_SUSPENDED_WORK_CHANGED`, naming the paths; nothing is adopted.
 */
async function assertHeldWorkUnchanged(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<void> {
  const facts = await dependencies.boundary.facts(journal.workspaceId);
  if (facts === undefined) {
    return;
  }

  const now = new Map(facts.paths.map((fact) => [fact.path, fact]));
  const changed = heldDeclaredOf(journal)
    .filter((entry) => {
      const fact = now.get(entry.path);

      return (
        entry.oversize === true ||
        fact === undefined ||
        fact.oversize === true ||
        fact.sha256 !== entry.sha256
      );
    })
    .map((entry) => entry.path);
  const mixed = selectAttemptLedgerEntries(
    await dependencies.ledger(journal.workspaceId, journal.subject.specId),
    attemptInvocations(journal),
  ).mixed;
  const paths = [...new Set([...changed, ...mixed])].sort();
  if (paths.length === 0 && !facts.incomplete) {
    return;
  }

  const listed = paths.slice(0, ERROR_DETAIL_PATHS_MAX);
  const more =
    paths.length > listed.length ? ` and ${String(paths.length - listed.length)} more` : '';
  // A file too large to verify when the agent stopped can never be verified: undoing a change does
  // not help, only Reject or Take over do.
  if (heldDeclaredOf(journal).some((entry) => entry.oversize === true)) {
    throw new WorkflowError(
      'WORKFLOW_SUSPENDED_WORK_CHANGED',
      `The agent's work includes files too large to verify: ${listed.join(', ')}${more}. Nothing was committed, and this suspension cannot be confirmed: reject it (the agent continues the step) or take the attempt over.`,
    );
  }

  throw new WorkflowError(
    'WORKFLOW_SUSPENDED_WORK_CHANGED',
    facts.incomplete && paths.length === 0
      ? "SpecFlow cannot read every uncommitted file of the checkout now, so it cannot verify the agent's work; nothing was committed. Try again, or reject the suspension."
      : `Files of the agent's work changed since the agent stopped, or cannot be verified: ${listed.join(', ')}${more}. Nothing was committed. Undo those changes and confirm again, reject the suspension, or take the attempt over.`,
  );
}

/**
 * The held finish published and recorded (`confirming` → `confirmed`), in the caller's section: the
 * finish is re-judged with the proposal's own actor and input on the state now (a refusal records
 * nothing and the suspension stays held); a finish an earlier run published replays. Returns the
 * journal as recorded and the finish result.
 */
async function applyConfirm(
  dependencies: AgentAttemptDependencies,
  snapshot: ExecutionSnapshot,
  confirming: AgentAttemptJournal,
): Promise<{ readonly journal: AgentAttemptJournal; readonly finish: FinishStepResult }> {
  const { workflow } = dependencies;
  const proposal = confirming.proposal!;
  const held: AgentAttemptJournal = {
    ...confirming,
    suspension: {
      state: 'held',
      stepTitle: confirming.suspension!.stepTitle,
      heldAt: confirming.suspension!.heldAt,
    },
  };
  let plan;
  try {
    plan = await planFinish(
      workflow,
      snapshot,
      {
        subject: confirming.subject,
        step: confirming.step,
        attempt: confirming.attempt,
        input: proposal.input,
        actor: proposal.actor,
      },
      { agentProposal: true, taskHolds: proposal.taskHolds },
    );
  } catch (error) {
    // Refused now (a gate, an open rule): nothing was published, the suspension stays held.
    if (agentRefusalOf(error) !== undefined) {
      await dependencies.journal.publish(held);
    }

    throw error;
  }

  // The attempt's own write: its ledger entries name its last Turn, so the attempt commit takes them.
  const store = dependencies.attributedStore(confirming.turns.at(-1)!.invocationId);
  try {
    await store.apply(confirming.subject.specId, plan.kind === 'replayed' ? {} : plan.change);
  } catch (error) {
    if (agentRefusalOf(error) !== undefined && plan.kind !== 'replayed') {
      await dependencies.journal.publish(held);
    }

    throw error;
  }

  const awaiting = plan.result.position.state === 'awaiting-confirmation';
  const decision = confirming.suspension!.decision!;
  const declared = proposal.judged?.declared ?? [];
  const confirmed: AgentAttemptJournal = {
    ...confirming,
    proposal: { ...proposal, state: 'finalized' },
    suspension: { ...confirming.suspension!, state: 'confirmed' },
    // A transition that also needs the owner's own confirmation (D17) waits for it as ever.
    ...(awaiting ? { confirmation: { state: 'pending' as const } } : {}),
    postActions:
      decision.work !== undefined
        ? securePostActions(
            confirming,
            plan.stepTitle,
            declared,
            { suspended: { work: decision.work, by: 'owner' } },
            decision.at,
            decision.work,
          )
        : [
            {
              kind: 'attempt-commit',
              operationId: agentPostActionId(confirming.operationId, 'attempt-commit'),
              stepTitle: plan.stepTitle,
              state: 'pending',
              declared,
              suspended: { work: 'commit', by: 'owner' },
            },
          ],
  };
  await dependencies.journal.publish(confirmed);

  return { journal: confirmed, finish: plan.result };
}

/**
 * The owner's **Confirm** of a suspension held for them: the agent's work is committed as work in
 * progress and the escalating transition is taken (the Task goes on hold, its Specification learns
 * of the escalation), exactly as the proposal would have been applied, now with the owner's consent.
 * `confirmsDigest` must be the held suspension's digest (else `WORKFLOW_CONFIRMATION_CHANGED`); the
 * work must be as judged (else `WORKFLOW_SUSPENDED_WORK_CHANGED`, nothing written). The same
 * request again replays; a Confirm interrupted after its `confirming` record is completed by any
 * Confirm of the attempt, or by recovery.
 */
export async function confirmHeldSuspension(
  dependencies: AgentAttemptDependencies,
  input: ConfirmHeldSuspensionInput,
): Promise<ConfirmHeldSuspensionResult> {
  assertRequest(input, 'confirms an agent’s suspension');
  if (
    input.work !== undefined &&
    input.work !== 'commit' &&
    !isSecuredWorkDisposition(input.work)
  ) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Say what happens to the work: commit, set-aside or discard.',
    );
  }

  if (input.work === 'discard' && input.confirmDestructive !== true) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      "Discarding the agent's work removes its files from the checkout; confirm it (`--yes`).",
    );
  }

  const { workflow } = dependencies;
  const operation = workflow.operation ?? ((work) => work());

  return operation(async () => {
    const decided = await workflow.serialize(async () => {
      const snapshot = await workflow.store.read(input.subject.specId);
      const found = await attemptOf(dependencies, snapshot, input);
      if (!found?.journal.suspension) {
        mismatch(`${named(input)} has no suspension that waits for the owner.`);
      }

      const { journal } = found;
      const suspension = found.journal.suspension;
      const digest = decisionDigest('confirm-suspension', input);
      // The owner's choice, else the agent's proposal (the default the owner was shown), else commit.
      const work = input.work ?? journal.proposal?.work;
      if (suspension.state === 'confirmed') {
        if (suspension.decision?.requestDigest !== digest) {
          mismatch(`The suspension of ${named(input)} was confirmed already by another request.`);
        }

        // A replay writes nothing: the published finish, as it is recorded now.
        const replay = await planFinish(
          workflow,
          snapshot,
          {
            subject: journal.subject,
            step: journal.step,
            attempt: journal.attempt,
            input: journal.proposal!.input,
            actor: journal.proposal!.actor,
          },
          { agentProposal: true },
        );

        return { journal, finish: replay.result, replayed: true as const };
      }

      if (suspension.state === 'rejected') {
        mismatch(
          `The suspension of ${named(input)} was rejected already; the agent continues the step.`,
        );
      }

      if (suspension.state === 'held') {
        if (work === 'discard' && input.confirmDestructive !== true) {
          throw new WorkflowError(
            'WORKFLOW_INPUT_INVALID',
            'The agent proposed to discard its work, which removes its files from the checkout: confirm it (`--yes`), or choose another disposition with `--work commit` or `--work set-aside`.',
          );
        }

        if (input.confirmsDigest !== heldSuspensionDigest(journal)) {
          throw new WorkflowError(
            'WORKFLOW_CONFIRMATION_CHANGED',
            `The suspension of ${named(input)} changed since you were shown it. Read it again and confirm what you see.`,
          );
        }

        // Whatever happens to the agent's work, SpecFlow's records are committed.
        await assertNoGitOperation(
          dependencies,
          journal.workspaceId,
          'The suspension was not confirmed',
        );
        await assertHeldWorkUnchanged(dependencies, journal);
        if (isSecuredWorkDisposition(work)) {
          await assertWorkSecurable(dependencies, journal.workspaceId, heldDeclaredOf(journal));
        }
      }

      // Recorded before the publication: a crash after it completes this Confirm, never another.
      const confirming: AgentAttemptJournal =
        suspension.state === 'confirming'
          ? journal
          : {
              ...journal,
              suspension: {
                ...suspension,
                state: 'confirming',
                decision: {
                  requestDigest: digest,
                  actor: input.actor,
                  at: isoNow(workflow),
                  ...(isSecuredWorkDisposition(work) ? { work } : {}),
                },
              },
            };
      await dependencies.admission(undefined).admitWrite({ specId: input.subject.specId });
      if (confirming !== journal) {
        await dependencies.journal.publish(confirming);
      }

      return applyConfirm(dependencies, snapshot, confirming);
    });
    const postActions = await runAgentPostActions(dependencies, decided.journal.operationId);
    const { finish } = decided;

    return {
      subject: finish.subject,
      transition: finish.transition,
      position: finish.position,
      continuation: finish.continuation,
      ...(finish.specification && finish.specification.kind !== 'none'
        ? { specification: finish.specification }
        : {}),
      ...('replayed' in decided ? { replayed: true as const } : {}),
      postActions,
    };
  });
}

/** The text the owner's Reject queues for the agent's next Turn (the owner's own words follow). */
function rejectionMessage(transition: string, findings: number, feedback: string): string {
  // A refused proposal records no finding (ADR 0040); the Session that wrote them still holds them.
  const lost =
    findings === 0
      ? ''
      : ` The ${findings === 1 ? 'finding entry' : `${String(findings)} finding entries`} of that finish ${findings === 1 ? 'is' : 'are'} not in effect: pass again, with your next finish, what still holds.`;

  return `I rejected your proposal to suspend this step ("${transition}"). Continue the step.${lost}\n\n${feedback}`;
}

/**
 * The owner's **Reject** of a suspension held for them: the agent's proposal is refused
 * (`WORKFLOW_SUSPENSION_REJECTED`) and the same attempt continues: the owner's `feedback` is queued
 * as their message, which its next Turn (Continue) carries. Nothing is published, committed,
 * stashed or discarded, and the attempt's paths are no longer held (the attempt is open, as between
 * any two Turns). The Continue is a separate request: one refused (a changed baseline, a lost native
 * Session) leaves the attempt as it is, resumable. The same request again replays.
 */
export async function rejectHeldSuspension(
  dependencies: AgentAttemptDependencies,
  input: RejectHeldSuspensionInput,
): Promise<RejectHeldSuspensionResult> {
  assertRequest(input, 'rejects an agent’s suspension');
  if (input.rejectsDigest === undefined || !/^[0-9a-f]{64}$/u.test(input.rejectsDigest)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Name the suspension you reject: its digest as shown (`heldSuspension.confirmsDigest`, 64 hex digits).',
    );
  }

  const feedback = input.feedback.trim();
  if (feedback === '') {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Say what the agent should do instead: the feedback is required.',
    );
  }

  const { workflow } = dependencies;
  const operation = workflow.operation ?? ((work) => work());

  return operation(() =>
    workflow.serialize(async () => {
      const snapshot = await workflow.store.read(input.subject.specId);
      const found = await attemptOf(dependencies, snapshot, input);
      if (!found?.journal.suspension) {
        mismatch(`${named(input)} has no suspension that waits for the owner.`);
      }

      const { journal, record } = found;
      const suspension = found.journal.suspension;
      const digest = decisionDigest('reject-suspension', input);
      const result = (replayed: boolean): RejectHeldSuspensionResult => ({
        subject: input.subject,
        position: loadSubject(workflow.catalogue, snapshot, input.subject).run.position,
        continues: { step: record.step, attempt: record.attempt },
        ...(replayed ? { replayed: true as const } : {}),
        postActions: [],
      });
      if (suspension.state === 'rejected' && suspension.decision?.requestDigest === digest) {
        return result(true);
      }

      if (suspension.state !== 'held') {
        mismatch(
          suspension.state === 'rejected'
            ? `The suspension of ${named(input)} was rejected already; the agent continues the step.`
            : suspension.state === 'taken-over'
              ? `The attempt ${named(input)} was taken over; its suspension ended without a decision.`
              : `The suspension of ${named(input)} was confirmed; it can no longer be rejected.`,
        );
      }

      // Only the suspension the owner was shown: a retry of an earlier Reject whose answer was lost
      // never rejects the suspension the attempt proposed after it.
      if (input.rejectsDigest !== heldSuspensionDigest(journal)) {
        throw new WorkflowError(
          'WORKFLOW_CONFIRMATION_CHANGED',
          `The suspension of ${named(input)} changed since you were shown it. Read it again and reject what you see.`,
        );
      }

      const proposal = journal.proposal!;
      const loaded = loadSubject(workflow.catalogue, snapshot, input.subject);
      const label =
        findStep(loaded.definition, journal.step)?.transitions.find(
          (transition) => transition.id === proposal.transition,
        )?.label ?? proposal.transition;
      const findings = proposal.input.findings?.length ?? 0;
      const text = rejectionMessage(label, findings, feedback);
      if (text.length > AGENT_OWNER_NOTE_MAX_LENGTH) {
        throw new WorkflowError(
          'WORKFLOW_INPUT_INVALID',
          `The feedback is too long: the agent gets at most ${String(
            AGENT_OWNER_NOTE_MAX_LENGTH - rejectionMessage(label, findings, '').length,
          )} characters of it.`,
        );
      }

      const messages = journal.ownerMessages ?? [];
      if (messages.length >= AGENT_OWNER_MESSAGES_MAX) {
        throw new WorkflowError(
          'WORKFLOW_INPUT_INVALID',
          'The attempt holds as many owner messages as it can; take it over instead.',
        );
      }

      const at = isoNow(workflow);
      const rejected: AgentAttemptJournal = {
        ...journal,
        proposal: {
          ...proposal,
          state: 'refused',
          refusal: {
            code: SUSPENSION_REJECTED_CODE,
            message: `The owner rejected the suspension: ${feedback}`.slice(0, 4000),
          },
        },
        suspension: {
          ...suspension,
          state: 'rejected',
          decision: { requestDigest: digest, actor: input.actor, at },
        },
        ownerMessages: [
          ...messages,
          { messageId: dependencies.newId(), text, sentAt: at, state: 'queued' },
        ],
      };
      await dependencies.admission(undefined).admitWrite({ specId: input.subject.specId });
      await dependencies.journal.publish(rejected);

      return result(false);
    }),
  );
}

/**
 * Startup recovery of a Confirm a crash interrupted after its `confirming` record: the same
 * publication again (a published finish replays), then the attempt commit. Nothing for any other
 * journal. A refusal now leaves the suspension held for the owner.
 */
export async function recoverHeldSuspension(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<readonly PostActionResult[] | undefined> {
  if (journal.suspension?.state !== 'confirming') {
    return undefined;
  }

  const { workflow } = dependencies;
  await workflow.serialize(async () => {
    const current = await dependencies.journal.read(journal.operationId);
    if (current?.suspension?.state !== 'confirming') {
      return;
    }

    const snapshot = await workflow.store.read(current.subject.specId);
    await dependencies.admission(undefined).admitWrite({ specId: current.subject.specId });
    await applyConfirm(dependencies, snapshot, current);
  });

  return runAgentPostActions(dependencies, journal.operationId);
}
