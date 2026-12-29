import { createHash } from 'node:crypto';

import { Type } from 'typebox';
import { Value } from 'typebox/value';

import {
  ERROR_DETAIL_PATHS_MAX,
  FINDINGS_PER_FINISH_MAX_BYTES,
} from '@nevo/specflow-contracts/documents';
import {
  AGENT_OWNER_NOTE_MAX_LENGTH,
  AGENT_TASK_CHANGE_MAX_BYTES,
  AGENT_TASK_CHANGE_REASON_MAX_LENGTH,
  AGENT_TASK_CHANGES_MAX,
} from '@nevo/specflow-contracts/documents';
import type { AttemptWaitAction } from '@nevo/specflow-contracts/documents';

import { GIT_MESSAGE_MAX } from '../../../version-control/commits/git-message';
import type { JournalKind } from '../../../specs/durable';
import type { AttemptCommitWait } from '../../../specs/uncommitted/attempts';
import { WorkflowError } from '../../errors';
import { assertFinishInputShape } from '../../input-schema';
import { FEEDBACK_MAX, RESOURCE_BYTES_MAX } from '../../limits';
import type { FinishStepInput } from '../../operations/finish';
import { ActorSchema } from '../../state/codec';
import type { AgentActor, AgentWorkMode, OwnerActor, WorkflowSubject } from '../../state/model';

/**
 * The local journal of one agent attempt started for agent step execution, keyed by the attempt's `attemptId`
 * (its binding on the attempt record, `AgentAttemptBinding`). It holds what is never committed: the
 * binding of each Turn of the attempt and the agent's finish proposal. It lives under the Project's
 * local state, so a refused proposal is never part of the Specification's history.
 */

export const AGENT_ATTEMPT_JOURNAL_VERSION = 1;
/** The refusal of a proposal the owner's return overtook. A journal-only code, not a workflow error code. */
export const RETURN_REQUESTED_CODE = 'WORKFLOW_RETURN_REQUESTED';
export const AGENT_ATTEMPT_RELATIVE_DIR = 'engine/operations/agent-attempt';
/** The owner writes at most this many messages to one attempt (`AgentOwnerMessage`). */
export const AGENT_OWNER_MESSAGES_MAX = 40;
/** What one attempt records: the owner's messages, and one per answered Task change. */
const OWNER_MESSAGES_RECORDED_MAX = AGENT_OWNER_MESSAGES_MAX + AGENT_TASK_CHANGES_MAX;
/** One attempt takes at most this many Turns (each Continue is one). */
export const AGENT_ATTEMPT_TURNS_MAX = 100;
/** A Turn's dirty set names at most this many paths; more are cut (`truncated`). */
export const AGENT_DIRTY_PATHS_MAX = 500;
/** A dirty file larger than this is named but not hashed (`oversize`). */
export const AGENT_DIRTY_FILE_BYTES_MAX = 64 * 1024 * 1024;
/** A dirty path longer than this is not named; the set is `truncated`. */
export const AGENT_DIRTY_PATH_LENGTH_MAX = 1024;
/**
 * A commit summary names at most this many of its paths, of at most
 * {@link AGENT_COMMITTED_PATHS_CHARACTERS_MAX} characters together; more are cut (`truncated`), so
 * the names never push the journal past its size bound.
 */
export const AGENT_COMMITTED_PATHS_MAX = 200;
export const AGENT_COMMITTED_PATHS_CHARACTERS_MAX = 64 * 1024;
/**
 * What a proposal holds: 1 MiB for the finish input and the last Turn's dirty set (at most
 * {@link AGENT_DIRTY_PATHS_MAX} paths), and the findings, whose indented JSON takes less than three
 * times the size a finish is measured with (the shortest entry takes 69 bytes for 27). The Task
 * changes hold two texts each, which JSON escapes to at most twice their size. The feedback of a saved
 * Reject takes at most six bytes for a character.
 */
const AGENT_ATTEMPT_JOURNAL_MAX_BYTES =
  4 * RESOURCE_BYTES_MAX +
  3 * FINDINGS_PER_FINISH_MAX_BYTES +
  AGENT_TASK_CHANGES_MAX * 4 * AGENT_TASK_CHANGE_MAX_BYTES +
  6 * FEEDBACK_MAX;

/**
 * The trusted binding of one Turn of the attempt, recorded before it is dispatched: the Runtime
 * invocation (the execution claim's `operationId`) and the Session Turn. The last one is the
 * attempt's current Turn; a call bound to an earlier one is a late callback and is refused.
 */
export interface AgentTurnBinding {
  readonly invocationId: string;
  readonly turnId: string;
  readonly boundAt: string;
  /**
   * The digest of the Task context the Turn is briefed with (`taskContext.digest`, sha256 hex), read
   * in the start's section; absent for a Specification subject. A new attempt's first Turn has the
   * digest recorded on the attempt; a Continue's is the context as it is when it is bound.
   */
  readonly contextDigest?: string;
  /**
   * The digest of the request that bound the Turn (sha256 hex, computed by the Runtime over what the
   * owner asked for): a repeat of the same request id with another payload is refused, never read as
   * a retry of this Turn.
   */
  readonly requestDigest?: string;
  /**
   * The owner's note sent with this Turn (after the brief; a Continue's "note for the agent"),
   * at most `AGENT_OWNER_NOTE_MAX_LENGTH` characters; absent without one.
   */
  readonly ownerNote?: string;
  /**
   * When the attempt's finalize section ran for this Turn (it records the Turn's outcome and dirty
   * set and, in the same section, settles the Turn's execution claim).
   */
  readonly finalizedAt?: string;
}

/**
 * A message the owner wrote to the agent while the attempt was open (the Session's Composer), in the
 * order sent. Recorded before it is given to the agent, so a restart never loses it:
 *
 * - `queued`: not given to the agent yet; the next Turn of the attempt carries it (a Continue, or the
 *   continuation that starts once the current Turn ended);
 * - `sent`: written into the running Turn `invocationId`, not yet acknowledged by the provider; it
 *   counts as queued again once that Turn ended without the acknowledgement
 *   (`pendingAgentOwnerMessages`), unless the Session's transcript shows it was delivered;
 * - `delivered`: the provider took it into the agent's conversation, in the Turn `invocationId`, at
 *   `deliveredAt`: mid-Turn, when the provider echoed it (Claude's `isReplay` with the message's own
 *   uuid), or as part of the request a Continue's Turn started with. Delivered says the agent was
 *   given it, never that the model acted on it.
 */
export interface AgentOwnerMessage {
  readonly messageId: string;
  readonly text: string;
  /** The selected Session mode when queued; the later Turn must retain this choice. */
  readonly mode?: AgentWorkMode;
  readonly providerModeId?: string;
  readonly sentAt: string;
  readonly state: 'queued' | 'sent' | 'delivered';
  readonly invocationId?: string;
  readonly deliveredAt?: string;
}

/**
 * Why the attempt did not continue by itself with the owner's queued messages once its Turn ended
 * (a changed baseline, a busy project, an execution limit): what the Composer says beside them.
 * Cleared when a Turn of the attempt is bound.
 */
export interface AgentContinueRefusal {
  /** The agent option's reason (`baseline-changed`, …), else the refusal's code. */
  readonly reason: string;
  readonly message: string;
  readonly at: string;
}

/**
 * The owner messages the agent has not read and that no running Turn may still read, in the order
 * sent: `queued` ones, and `sent` ones whose Turn ended (finalized) or is no longer the current one.
 */
export function pendingAgentOwnerMessages(
  journal: Pick<AgentAttemptJournal, 'turns' | 'ownerMessages'>,
): readonly AgentOwnerMessage[] {
  const current = journal.turns.at(-1);

  return (journal.ownerMessages ?? []).filter(
    (message) =>
      message.state === 'queued' ||
      (message.state === 'sent' &&
        (message.invocationId !== current?.invocationId || current?.finalizedAt !== undefined)),
  );
}

/**
 * One path of a dirty set: its content hash (sha256 hex), `null` when it is not a regular file or
 * is larger than {@link AGENT_DIRTY_FILE_BYTES_MAX} (`oversize`, not hashed).
 */
export interface AgentDirtyPath {
  readonly path: string;
  readonly sha256: string | null;
  readonly oversize?: true;
}

/**
 * What was uncommitted in the attempt's checkout when a Turn's claim settled (every staged, modified,
 * removed or untracked path), recorded as data in the finalize section so the next Turn's dispatch
 * can tell what changed between Turns. Only the last settled Turn's set is kept.
 */
export interface AgentDirtySet {
  readonly invocationId: string;
  readonly recordedAt: string;
  /** Sorted by path. */
  readonly paths: readonly AgentDirtyPath[];
  /** More paths were dirty than the set names (see {@link AGENT_DIRTY_PATHS_MAX}). */
  readonly truncated?: true;
}

/**
 * The paths an attribution refusal names (`boundary/attribution.ts`; the contracts'
 * `WorkflowAttribution`): the first `ERROR_DETAIL_PATHS_MAX` of them, sorted, of `count`.
 */
export interface AttributionDetails {
  readonly paths: readonly string[];
  readonly count: number;
  readonly undeclared?: readonly string[];
  readonly unchanged?: readonly string[];
  readonly remedies?: readonly ('classify' | 'delete' | 'restore')[];
  readonly incomplete?: true;
}

export interface AgentRefusal {
  readonly code: string;
  readonly message: string;
  /** The paths an attribution refusal named (`AttributionRefusalError`), for the owner's view. */
  readonly attribution?: AttributionDetails;
}

/**
 * The owner's return of the step while the attempt's Turn may still run (D19): recorded while the
 * agent's claim is held, applied as the attempt's `returned` outcome only in the finalize section,
 * once the Turn is proven stopped. `refused`: the finalize re-validation refused it (`refusal`); the
 * attempt stays active.
 */
export interface AgentReturnRequest {
  readonly step: string;
  readonly feedback?: string;
  readonly actor: OwnerActor;
  readonly requestedAt: string;
  readonly state: 'requested' | 'applied' | 'refused';
  readonly refusal?: AgentRefusal;
}

/**
 * The post actions of a finalized attempt, run after the finalize section released the control
 * lock, in their order: an action runs only once every one before it is `done`
 * ({@link currentPostActionOf}). `attempt-commit` is the attempt's one Engine-owned commit (D15); it
 * takes the place of the workflow finish post action (`commit-execution-state`) for an agent
 * attempt. `work-snapshot` (ADR 0037) secures the agent's files on a private ref and cleans them
 * back to the base before that commit, when the owner chose to discard the work.
 */
export type AgentPostActionKind = 'attempt-commit' | 'work-snapshot';

/**
 * The dispositions of an agent's partial work that secure it on a private ref (ADR 0037) instead of
 * committing it: `set-aside` (kept to resume later) and `discard` (removed, recoverable until the
 * Specification closes). Never an execution state (suspended) nor an operation on the secured work
 * (Restore, Drop).
 */
export type SecuredWorkDisposition = 'set-aside' | 'discard';

export const isSecuredWorkDisposition = (work: unknown): work is SecuredWorkDisposition =>
  work === 'set-aside' || work === 'discard';

/**
 * What a `work-snapshot` action does: `disposition` the owner's choice for the work, `at` the date
 * the snapshot commit carries (fixed, so a run repeated after a crash builds the same commit).
 */
export interface AgentWorkSnapshotAction {
  readonly disposition: SecuredWorkDisposition;
  readonly at: string;
}

/**
 * The work an attempt started with, restored from set-aside or secured work at its start (ADR
 * 0037): the attempt that left it, how the owner had secured it (`disposition`), the snapshot commit, the base it came back on (`A`: the one it was secured
 * on; `B`: a later one where none of its files changed) and each file with its restored content hash
 * (`null`: removed). A dirty file with exactly
 * this content is the attempt's baseline, never someone else's change.
 */
export interface AgentInheritedWork {
  readonly fromAttemptId: string;
  readonly disposition: SecuredWorkDisposition;
  readonly snapshot: string;
  readonly tier: 'A' | 'B';
  readonly paths: readonly { readonly path: string; readonly sha256: string | null }[];
}

/**
 * A changed file the agent declared (`changes.paths`), with its content hash (sha256 hex) when the
 * step state was published: `null` for a file the attempt removed. The attempt commit takes it only
 * while its content still is this. `oversize`: too large to hash; it is never committed.
 */
export interface AgentDeclaredPath {
  readonly path: string;
  readonly sha256: string | null;
  readonly oversize?: true;
}

/**
 * What an attempt commit is, recorded when it first waits for an unfinished Git operation (ADR 0047):
 * the ledger, HEAD and the branch can all be others once the operation ended.
 */
export interface AgentWaitedCommit {
  readonly branch: string;
  /** HEAD when the commit began to wait. */
  readonly head: string;
  /** The files SpecFlow saved for the attempt, with their content; the declared ones have theirs. */
  readonly saved: readonly AgentDeclaredPath[];
}

/** What one of the host's post actions reported (`PostActionResult`, without its message). */
export interface AgentPostActionOutcome {
  readonly action: string;
  readonly status: 'completed' | 'skipped' | 'failed';
  readonly code?: string;
  /** What Git itself said (cleaned and bounded) when it refused the commit. */
  readonly gitMessage?: string;
  /** The commit a completed `attempt-commit` made. */
  readonly commit?: AgentCommitSummary;
  /** The snapshot a completed `work-snapshot` made: its commit, base and file count. */
  readonly snapshot?: { readonly sha: string; readonly base: string; readonly files: number };
  /**
   * `owner`: the owner committed the attempt's work in place of its failed commit (ADR 0029): the
   * last of their commits that left none of it uncommitted.
   */
  readonly by?: 'owner';
}

/**
 * An owner's commit of checkout files (ADR 0029) that took some of a failed attempt commit's
 * paths, recorded `pending` before that commit runs (a crash leaves the intent, which the manual
 * commit journal of `operationId` resolves), then `committed` with its sha, or dropped when it
 * committed nothing. Once nothing of the attempt's work is uncommitted, its attempt commit is `done`.
 */
export interface AgentOwnerCommit {
  readonly operationId: string;
  readonly at: string;
  readonly state: 'pending' | 'committed';
  readonly sha?: string;
  /** The attempt's paths the commit takes (checkout-relative, sorted, bounded). */
  readonly paths: readonly string[];
}

/**
 * A commit an attempt commit made: its sha (absent when every path already equalled HEAD), how many
 * of its paths SpecFlow wrote (`documents`: documents, Task files and execution state) and how many
 * are the agent's declared files (`files`).
 */
export interface AgentCommitSummary {
  readonly sha?: string;
  readonly documents: number;
  readonly files: number;
  /**
   * The checkout-relative paths the commit held, sorted (absent in an older journal), at most
   * {@link AGENT_COMMITTED_PATHS_MAX}; `truncated` when more were committed. What the history lists
   * as the attempt's committed work once the ledger no longer holds it.
   */
  readonly paths?: readonly string[];
  readonly truncated?: true;
}

/**
 * One post action of the attempt, recorded `pending` in the finalize section before the claim
 * settles, so a crash after the section resumes it rather than losing it. Its `operationId` derives
 * from `(attemptId, kind)` ({@link agentPostActionId}): a retry or a restart runs the same operation.
 */
export interface AgentPostActionRecord {
  readonly kind: AgentPostActionKind;
  readonly operationId: string;
  /** The finished step's title, which the post action words its work with. */
  readonly stepTitle: string;
  /**
   * `pending`: not run yet (or interrupted); `done`: it ran and nothing failed; `failed`: it ran and
   * reported a failure, kept for a retry (`retryAgentPostActions`).
   */
  readonly state: 'pending' | 'done' | 'failed';
  /** What its last run did (`done` and `failed` only). */
  readonly outcomes?: readonly AgentPostActionOutcome[];
  /** When its last run was recorded (`done` and `failed` only; absent in an older journal). */
  readonly ranAt?: string;
  /**
   * How many runs of it were recorded (absent: none). A run that is not recorded yet (a crash
   * before its record) is repeated with the same operation; a retry after a recorded failure is a
   * new one ({@link agentPostActionRunId}).
   */
  readonly runs?: number;
  /**
   * `attempt-commit`: the declared paths with the hashes recorded when the step was published;
   * `work-snapshot`: the files it secures (empty for the commit that follows it).
   */
  readonly declared?: readonly AgentDeclaredPath[];
  /** `attempt-commit` that waited, or still waits, for a Git operation: what it commits. */
  readonly waited?: AgentWaitedCommit;
  /** `work-snapshot` only: what it does. */
  readonly snapshot?: AgentWorkSnapshotAction;
  /** `attempt-commit`: the owner's commits of its work while it failed (oldest first). */
  readonly ownerCommits?: readonly AgentOwnerCommit[];
  /**
   * `attempt-commit` of an attempt that ended suspended (its proposal took an escalating
   * transition, #328): the commit is labelled work in progress (`Nevo-Outcome: suspended`), never
   * read as finished work.
   */
  readonly suspended?: AgentSuspendedCommit;
  /**
   * `attempt-commit` of an attempt the owner interrupted (ADR 0036): the commit is labelled work in
   * progress (`Nevo-Outcome: interrupted`), never read as finished work. At most one of `suspended`
   * and `interrupted` is set.
   */
  readonly interrupted?: AgentInterruptedCommit;
}

/**
 * How an interrupted attempt's commit came to be (`Nevo-Work`, `Nevo-Delegated`): `work: commit`
 * when it carries the agent's work in progress (absent when it records only SpecFlow's own records);
 * `by`: who decided to commit it (the owner's interrupt; `definition` is reserved for a delegation
 * no actor uses yet).
 */
export interface AgentInterruptedCommit {
  /** `set-aside`, `discard`: the agent's files were secured and cleaned by the `work-snapshot` before it. */
  readonly work?: 'commit' | SecuredWorkDisposition;
  readonly by: 'owner' | 'definition';
}

/**
 * The owner's interrupt of the open attempt (ADR 0036), recorded before anything else is written:
 *
 * - `interrupting`: the decision is recorded; the run change (the attempt's `interrupted` outcome) may
 *   or may not have been written. The attempt's paths are held as for a pending attempt commit, and
 *   no Turn, Continue, Take over, Return or owner message of it is accepted. The same request, or
 *   recovery, completes it;
 * - `interrupted`: the run change is written and the attempt commit (work in progress) is its post
 *   action.
 *
 * `judged` is the work the interrupt was judged on: the declared files with their hashes (what the
 * commit takes besides SpecFlow's own entries, `declared`) and the attempt's ledger paths then
 * (`ledger`); `invocationId` the last Turn it was judged with (recovery re-checks it); `digest` the
 * `interruptsDigest` the owner named; `undelivered` the owner messages not confirmed as read then.
 */
export interface AgentInterruption {
  readonly state: 'interrupting' | 'interrupted';
  readonly work: 'none' | 'commit' | SecuredWorkDisposition;
  readonly stepTitle: string;
  readonly invocationId: string;
  readonly judged: {
    readonly declared: readonly AgentDeclaredPath[];
    readonly ledger: readonly string[];
  };
  readonly digest: string;
  readonly undelivered: readonly string[];
  readonly decision: {
    /** The digest of the owner's request (its kind, attempt, request id, work and digest). */
    readonly requestDigest: string;
    readonly actor: OwnerActor;
    readonly at: string;
    readonly by: 'owner';
  };
}

/**
 * How a suspended attempt's commit came to be (`Nevo-Work`, `Nevo-Delegated`): `work: commit` when
 * it carries the agent's work in progress (absent when it records only SpecFlow's own records, a
 * suspension without work); `by`: who decided to commit it, the owner's Confirm or the workflow
 * definition's delegation (`work.delegated: [commit]`). A suspension without work needs nobody.
 */
export interface AgentSuspendedCommit {
  /** `set-aside`, `discard`: the agent's files were secured and cleaned by the `work-snapshot` before it. */
  readonly work?: 'commit' | SecuredWorkDisposition;
  readonly by?: 'owner' | 'definition';
}

/**
 * - `pending`: validated at submission, waiting for the Turn to end and be finalized;
 * - `refused`: the finalize re-validation refused it (`refusal`), or the owner rejected its
 *   suspension (`WORKFLOW_SUSPENSION_REJECTED`); the attempt stays active and a new proposal may
 *   replace it;
 * - `held`: judged at the finalize and NOT published: an escalating proposal with uncommitted work
 *   waits inside the open attempt for the owner's Confirm or Reject (`suspension`, #328 S3a);
 * - `finalized`: published in the execution store; it never changes again.
 */
export type AgentProposalState = 'pending' | 'refused' | 'held' | 'finalized';

/**
 * What the finalize decided about an escalating proposal's work (#328), recorded with its judgement
 * so a finalize run again never decides it again on the checkout as it is by then: `held` for the
 * owner, or `publish`ed with the disposition the definition delegated (`work`; absent when there was
 * no work to decide on).
 */
export type AgentJudgedSuspension =
  | { readonly kind: 'held' }
  | { readonly kind: 'publish'; readonly work?: 'commit' | SecuredWorkDisposition };

/**
 * The agent's finish proposal: the same finish input a person submits, validated with the owner's
 * finish rules when it was submitted. `requestDigest` is the finish digest (`finishDigest` of
 * step, attempt and input), the one the published attempt records, so publishing it again is a replay.
 */
export interface AgentFinishProposal {
  readonly requestDigest: string;
  /** The Turn that submitted it. */
  readonly invocationId: string;
  /** The trusted actor of that Turn; the finalized finish is recorded with exactly this actor. */
  readonly actor: AgentActor;
  readonly input: FinishStepInput['input'];
  /**
   * The files outside the Engine's folders the attempt changed, as the agent declared them (sorted;
   * absent when none). Part of what makes two proposals the same.
   */
  readonly changes?: { readonly paths: readonly string[] };
  /** The transition the input takes, as validated at submission. */
  readonly transition: string;
  /**
   * An escalating proposal only: what the agent proposed for its uncommitted work (`workflow finish
   * --work`). Applied at the finalize only when the transition delegates it; otherwise the owner's
   * Confirm starts from it. Part of what makes two proposals the same.
   */
  readonly work?: 'commit' | SecuredWorkDisposition;
  /**
   * The `holds` of the Tasks its Task decisions name, as they were when it was submitted: Confirm
   * applies a decision only to that hold (`pendingTaskDecisions`). Absent when none was ever on hold.
   */
  readonly taskHolds?: Readonly<Record<string, number>>;
  readonly submittedAt: string;
  /**
   * What the finalize judged the proposal on, recorded durably before it publishes the step state:
   * each declared path with its content hash as the attribution check read it (none with Git off).
   * A finalize run again after a crash past that publication (a replay) takes exactly these hashes
   * for the attempt commit, never the checkout as it is then, so a later edit by someone else is
   * never attributed to the agent (the commit refuses a path whose content no longer matches).
   * `suspension`: an escalating proposal's decision on its work, judged with the same checkout.
   */
  readonly judged?: {
    readonly declared: readonly AgentDeclaredPath[];
    readonly suspension?: AgentJudgedSuspension;
  };
  readonly state: AgentProposalState;
  /** Why the finalize re-validation refused it (`state: refused` only). */
  readonly refusal?: AgentRefusal;
}

/**
 * The owner took the attempt over (F17, D19) once its last Turn's claim was settled: the attempt
 * ended `taken-over` and the owner's own attempt `attempt` of the step started. Nothing the agent
 * wrote is undone or committed by it.
 */
export interface AgentTakeOver {
  readonly actor: OwnerActor;
  readonly at: string;
  /** The owner's attempt that took it over. */
  readonly attempt: number;
}

/**
 * An agent's suspension of the step with uncommitted work, held for the owner (#328 S3a, option H):
 * the attempt stays open, its proposal `held`, and nothing is published or committed until the owner
 * decides.
 *
 * - `held`: waits for the owner (the attempt's paths are held, `held-suspension`);
 * - `confirming`: the owner's Confirm is being applied (recorded before its publication, so a crash
 *   between the publication and the journal completes the same Confirm, never a second one);
 * - `confirmed`: published; the attempt's commit (work in progress) is its post action;
 * - `rejected`: the owner rejected it; the proposal is `refused` and the attempt continues;
 * - `taken-over`: the owner took the attempt over while it was held (the journal's `takeOver`); the
 *   proposal is `refused`, nothing was committed. Kept so the history still says it was proposed.
 */
export interface AgentSuspension {
  readonly state: 'held' | 'confirming' | 'confirmed' | 'rejected' | 'taken-over';
  /** The step's title when it was held (what the hold and the commit word it with). */
  readonly stepTitle: string;
  readonly heldAt: string;
  /** The owner's decision (`confirming`, `confirmed`, `rejected`). */
  readonly decision?: {
    /** The digest of the owner's request (its kind, attempt and request id): a repeat replays. */
    readonly requestDigest: string;
    readonly actor: OwnerActor;
    readonly at: string;
    /** A Confirm that sets the work aside or discards it (ADR 0037); absent: it is committed. */
    readonly work?: SecuredWorkDisposition;
  };
}

/**
 * A change of its own Task's `task.md` the agent proposed (ADR 0026 D24). It lives only here: local
 * state that survives a restart, never the Specification's history. The states are the contract's
 * (`AgentTaskChangeSchema`); the ones an ended attempt leaves `open` read as `closed`.
 */
export interface AgentTaskChangeRecord {
  readonly proposalId: string;
  /** The Turn that proposed it. */
  readonly invocationId: string;
  readonly reason: string;
  /** `task.md` when it was proposed, and its revision: the only one it is written over. */
  readonly before: string;
  readonly baseRevision: string;
  /** The whole text the owner is asked to allow. */
  readonly after: string;
  readonly proposedAt: string;
  readonly state: 'open' | 'allowed' | 'denied' | 'outdated' | 'replaced' | 'closed';
  readonly closedAt?: string;
  /** Who answered (`allowed`, `denied`, `outdated`), and the message that told the agent. */
  readonly actor?: OwnerActor;
  readonly messageId?: string;
  /** The note a finished attempt left in its place (`closed`). */
  readonly noteId?: string;
}

/** The change that waits for the owner, if any: at most one, and none once the attempt ended. */
export function openTaskChangeOf(journal: AgentAttemptJournal): AgentTaskChangeRecord | undefined {
  return isAttemptResolved(journal)
    ? undefined
    : journal.taskChanges?.find((change) => change.state === 'open');
}

export interface AgentAttemptJournal {
  readonly version: typeof AGENT_ATTEMPT_JOURNAL_VERSION;
  /** The attempt's `attemptId`. */
  readonly operationId: string;
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
  /** The actor the attempt was started with. */
  readonly actor: AgentActor;
  readonly workspaceId: string;
  /** In binding order; never empty. */
  readonly turns: readonly AgentTurnBinding[];
  readonly proposal?: AgentFinishProposal;
  /** Recorded only by the owner's return during the attempt; applied by the finalize section. */
  readonly returnRequest?: AgentReturnRequest;
  /** The dirty set of the last Turn whose claim settled. */
  readonly dirtySet?: AgentDirtySet;
  /** Only once the attempt was finalized (its proposal `finalized`), whatever the owner decides after. */
  readonly postActions?: readonly AgentPostActionRecord[];
  /** Only once the owner took the attempt over. */
  readonly takeOver?: AgentTakeOver;
  /** Only when the finalize held the proposal for the owner's confirmation (D17). */
  readonly confirmation?: AgentOwnerConfirmation;
  /** The owner's messages to the agent during the attempt, in the order sent. */
  readonly ownerMessages?: readonly AgentOwnerMessage[];
  /** Why the attempt did not continue by itself with its queued messages (cleared by a new Turn). */
  readonly continueRefusal?: AgentContinueRefusal;
  /** The suspension the agent proposed with uncommitted work, and the owner's decision on it. */
  readonly suspension?: AgentSuspension;
  /** Only once the owner interrupted the attempt (ADR 0036). */
  readonly interruption?: AgentInterruption;
  /** The secured work the attempt's start restored (ADR 0037). */
  readonly inherited?: AgentInheritedWork;
  /** The changes of its own Task the agent proposed, oldest first; at most one is `open`. */
  readonly taskChanges?: readonly AgentTaskChangeRecord[];
}

/**
 * A finalized proposal that takes a decision only the owner takes (D17): the attempt ended and the
 * run waits at its transition. Its attempt commit (D15) is recorded as a post action at the finalize
 * like any finished attempt's (owner decision 2026-11-21: commit at finish), so nothing of the
 * agent's work stays uncommitted whatever the owner decides; Confirm then applies the transition as
 * an ordinary owner write, and Reject returns to the step. The journal stays active until decided.
 */
export interface AgentOwnerConfirmation {
  readonly state: 'pending' | 'confirmed' | 'rejected';
  /**
   * The commit operation id of the owner's decision's store change, recorded with the decision: the
   * owner's commit of a replayed Confirm or Reject, and of the Retry of a confirmed attempt, names
   * it. Absent while pending, and for a decision whose record was repaired after a crash.
   */
  readonly operationIds?: readonly string[];
  /** The owner's answer given while an agent worked in the checkout (ADR 0049). */
  readonly answer?: SavedOwnerAnswer;
}

/** The reason an answer was not applied is cut to this length. */
export const ANSWER_REASON_MAX_LENGTH = 4000;

/**
 * The owner's Confirm or Reject of the attempt's result, given while an agent Turn held the checkout
 * (ADR 0049):
 *
 * - `saved`: it waits to be applied, or to be withdrawn;
 * - `needs-review`: it could not be applied (`reason`); the result waits for the owner again;
 * - `applied`: the run records the decision and its commit is still to be made. Then the answer is
 *   removed: what is left of it is the decision in the run.
 */
export interface SavedOwnerAnswer {
  readonly state: 'saved' | 'needs-review' | 'applied';
  readonly decision: 'confirm' | 'reject';
  /** The request that gave the answer: applying it repeats that request. */
  readonly requestId: string;
  readonly actor: OwnerActor;
  readonly savedAt: string;
  /** Its place among the saved answers, given under the control lock. */
  readonly order: number;
  /** The id of the change that applies it, fixed here so that a crash cannot lose its commit. */
  readonly operationId: string;
  /** A Confirm: the digest of what the owner was shown. */
  readonly confirmsDigest?: string;
  /** A Reject: what should change. */
  readonly feedback?: string;
  /**
   * `needs-review`: why it could not be applied; `saved`: what kept it from being applied last;
   * `applied`: why its commit failed again.
   */
  readonly reason?: { readonly code: string; readonly message: string };
}

/**
 * Why the attempt's own commit (D15) still waits ({@link AttemptCommitWait}); `undefined` once it
 * ran (or it has none).
 */
export function attemptCommitWaitOf(journal: AgentAttemptJournal): AttemptCommitWait | undefined {
  const action = currentPostActionOf(journal);
  if (action === undefined) {
    return undefined;
  }

  if (action.state === 'pending') {
    return { reason: 'attempt-commit-pending', action: waitActionOf(action) };
  }

  const failed = action.outcomes?.find((outcome) => outcome.status === 'failed');

  return {
    reason: 'attempt-commit-failed',
    ...(failed?.code !== undefined ? { code: failed.code } : {}),
    ...(failed?.gitMessage !== undefined ? { gitMessage: failed.gitMessage } : {}),
    action: waitActionOf(action),
  };
}

/** The post action that waits as the surfaces name it: the set-aside, the discard or the commit. */
export function waitActionOf(
  action: Pick<AgentPostActionRecord, 'kind' | 'snapshot'>,
): AttemptWaitAction {
  return action.kind === 'attempt-commit'
    ? 'attempt-commit'
    : action.snapshot?.disposition === 'set-aside'
      ? 'work-set-aside'
      : 'work-discard';
}

/**
 * The first post action of the attempt that is not `done`: the one that runs next (or waits for a
 * retry). Every later one waits for it. `undefined` when all ran (or there are none).
 */
export function currentPostActionOf(
  journal: Pick<AgentAttemptJournal, 'postActions'>,
): AgentPostActionRecord | undefined {
  return journal.postActions?.find((action) => action.state !== 'done');
}

/** The completed `work-snapshot` of the attempt: the snapshot its records commit names. */
export function workSnapshotOf(
  journal: Pick<AgentAttemptJournal, 'postActions'>,
): { readonly sha: string; readonly base: string; readonly files: number } | undefined {
  const action = journal.postActions?.find((entry) => entry.kind === 'work-snapshot');

  return action?.state === 'done'
    ? action.outcomes?.find((outcome) => outcome.snapshot !== undefined)?.snapshot
    : undefined;
}

/** How the attempt's work was secured (set aside or discarded), once its snapshot is done. */
export function securedDispositionOf(
  journal: Pick<AgentAttemptJournal, 'postActions'>,
): SecuredWorkDisposition | undefined {
  const action = journal.postActions?.find((entry) => entry.kind === 'work-snapshot');

  return workSnapshotOf(journal) !== undefined ? action?.snapshot?.disposition : undefined;
}

/**
 * The attempt ended: its proposal was published, the owner's return was applied, the owner took it
 * over, or the owner's interrupt was written.
 */
export function isAttemptResolved(journal: AgentAttemptJournal): boolean {
  return (
    journal.proposal?.state === 'finalized' ||
    journal.returnRequest?.state === 'applied' ||
    journal.takeOver !== undefined ||
    journal.interruption?.state === 'interrupted'
  );
}

/** Ended, and nothing of it is left to run: its journal can move to `settled/`. */
export function isAttemptJournalSettled(journal: AgentAttemptJournal): boolean {
  return (
    isAttemptResolved(journal) &&
    journal.confirmation?.state !== 'pending' &&
    journal.confirmation?.answer === undefined &&
    (journal.postActions ?? []).every((action) => action.state === 'done')
  );
}

const closed = { additionalProperties: false } as const;
const uuid = Type.String({
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
});
const text = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const timestamp = Type.String({ minLength: 20, maxLength: 40 });
const sha256 = Type.String({ pattern: '^[0-9a-f]{64}$' });
const securedWork = Type.Union([Type.Literal('set-aside'), Type.Literal('discard')]);
const pathList = Type.Array(text(AGENT_DIRTY_PATH_LENGTH_MAX), {
  maxItems: ERROR_DETAIL_PATHS_MAX,
});
const declaredPaths = Type.Array(
  Type.Object(
    {
      path: text(AGENT_DIRTY_PATH_LENGTH_MAX),
      sha256: Type.Union([sha256, Type.Null()]),
      oversize: Type.Optional(Type.Literal(true)),
    },
    closed,
  ),
  { maxItems: AGENT_DIRTY_PATHS_MAX },
);
const refusal = Type.Object(
  {
    code: text(100),
    message: text(4000),
    attribution: Type.Optional(
      Type.Object(
        {
          paths: pathList,
          count: Type.Integer({ minimum: 0 }),
          undeclared: Type.Optional(pathList),
          unchanged: Type.Optional(pathList),
          remedies: Type.Optional(
            Type.Array(
              Type.Union([
                Type.Literal('classify'),
                Type.Literal('delete'),
                Type.Literal('restore'),
              ]),
              {
                maxItems: 3,
              },
            ),
          ),
          incomplete: Type.Optional(Type.Literal(true)),
        },
        closed,
      ),
    ),
  },
  closed,
);

const JournalSchema = Type.Object(
  {
    version: Type.Literal(AGENT_ATTEMPT_JOURNAL_VERSION),
    operationId: uuid,
    subject: Type.Union([
      Type.Object({ kind: Type.Literal('specification'), specId: text(200) }, closed),
      Type.Object({ kind: Type.Literal('task'), specId: text(200), taskId: text(200) }, closed),
    ]),
    step: text(200),
    attempt: Type.Integer({ minimum: 1 }),
    actor: ActorSchema,
    workspaceId: uuid,
    turns: Type.Array(
      Type.Object(
        {
          invocationId: uuid,
          turnId: text(200),
          boundAt: timestamp,
          contextDigest: Type.Optional(sha256),
          requestDigest: Type.Optional(sha256),
          ownerNote: Type.Optional(
            Type.String({ minLength: 1, maxLength: AGENT_OWNER_NOTE_MAX_LENGTH }),
          ),
          finalizedAt: Type.Optional(timestamp),
        },
        closed,
      ),
      { minItems: 1, maxItems: AGENT_ATTEMPT_TURNS_MAX },
    ),
    proposal: Type.Optional(
      Type.Object(
        {
          requestDigest: Type.String({ pattern: '^[0-9a-f]{64}$' }),
          invocationId: uuid,
          actor: ActorSchema,
          input: Type.Unknown(),
          work: Type.Optional(Type.Union([Type.Literal('commit'), securedWork])),
          changes: Type.Optional(
            Type.Object(
              {
                paths: Type.Array(text(AGENT_DIRTY_PATH_LENGTH_MAX), {
                  minItems: 1,
                  maxItems: AGENT_DIRTY_PATHS_MAX,
                }),
              },
              closed,
            ),
          ),
          transition: text(200),
          taskHolds: Type.Optional(
            Type.Record(Type.String({ maxLength: 200 }), Type.Integer({ minimum: 1 })),
          ),
          submittedAt: timestamp,
          judged: Type.Optional(
            Type.Object(
              {
                declared: declaredPaths,
                suspension: Type.Optional(
                  Type.Union([
                    Type.Object({ kind: Type.Literal('held') }, closed),
                    Type.Object(
                      {
                        kind: Type.Literal('publish'),
                        work: Type.Optional(Type.Union([Type.Literal('commit'), securedWork])),
                      },
                      closed,
                    ),
                  ]),
                ),
              },
              closed,
            ),
          ),
          state: Type.Union([
            Type.Literal('pending'),
            Type.Literal('refused'),
            Type.Literal('held'),
            Type.Literal('finalized'),
          ]),
          refusal: Type.Optional(refusal),
        },
        closed,
      ),
    ),
    suspension: Type.Optional(
      Type.Object(
        {
          state: Type.Union([
            Type.Literal('held'),
            Type.Literal('confirming'),
            Type.Literal('confirmed'),
            Type.Literal('rejected'),
            Type.Literal('taken-over'),
          ]),
          stepTitle: text(1000),
          heldAt: timestamp,
          decision: Type.Optional(
            Type.Object(
              {
                requestDigest: sha256,
                actor: ActorSchema,
                at: timestamp,
                work: Type.Optional(securedWork),
              },
              closed,
            ),
          ),
        },
        closed,
      ),
    ),
    returnRequest: Type.Optional(
      Type.Object(
        {
          step: text(200),
          feedback: Type.Optional(text(32768)),
          actor: ActorSchema,
          requestedAt: timestamp,
          state: Type.Union([
            Type.Literal('requested'),
            Type.Literal('applied'),
            Type.Literal('refused'),
          ]),
          refusal: Type.Optional(refusal),
        },
        closed,
      ),
    ),
    dirtySet: Type.Optional(
      Type.Object(
        {
          invocationId: uuid,
          recordedAt: timestamp,
          paths: Type.Array(
            Type.Object(
              {
                path: text(AGENT_DIRTY_PATH_LENGTH_MAX),
                sha256: Type.Union([sha256, Type.Null()]),
                oversize: Type.Optional(Type.Literal(true)),
              },
              closed,
            ),
            { maxItems: AGENT_DIRTY_PATHS_MAX },
          ),
          truncated: Type.Optional(Type.Literal(true)),
        },
        closed,
      ),
    ),
    ownerMessages: Type.Optional(
      Type.Array(
        Type.Object(
          {
            messageId: uuid,
            text: Type.String({ minLength: 1, maxLength: AGENT_OWNER_NOTE_MAX_LENGTH }),
            mode: Type.Optional(
              Type.Union([
                Type.Literal('read-only'),
                Type.Literal('workspace-write'),
                Type.Literal('unrestricted'),
              ]),
            ),
            providerModeId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
            sentAt: timestamp,
            state: Type.Union([
              Type.Literal('queued'),
              Type.Literal('sent'),
              Type.Literal('delivered'),
            ]),
            invocationId: Type.Optional(uuid),
            deliveredAt: Type.Optional(timestamp),
          },
          closed,
        ),
        { maxItems: OWNER_MESSAGES_RECORDED_MAX },
      ),
    ),
    continueRefusal: Type.Optional(
      Type.Object({ reason: text(100), message: text(4000), at: timestamp }, closed),
    ),
    confirmation: Type.Optional(
      Type.Object(
        {
          state: Type.Union([
            Type.Literal('pending'),
            Type.Literal('confirmed'),
            Type.Literal('rejected'),
          ]),
          operationIds: Type.Optional(Type.Array(uuid, { maxItems: 1 })),
          answer: Type.Optional(
            Type.Object(
              {
                state: Type.Union([
                  Type.Literal('saved'),
                  Type.Literal('needs-review'),
                  Type.Literal('applied'),
                ]),
                decision: Type.Union([Type.Literal('confirm'), Type.Literal('reject')]),
                requestId: uuid,
                actor: ActorSchema,
                savedAt: timestamp,
                order: Type.Integer({ minimum: 1 }),
                operationId: uuid,
                confirmsDigest: Type.Optional(sha256),
                feedback: Type.Optional(text(FEEDBACK_MAX)),
                reason: Type.Optional(
                  Type.Object({ code: text(100), message: text(ANSWER_REASON_MAX_LENGTH) }, closed),
                ),
              },
              closed,
            ),
          ),
        },
        closed,
      ),
    ),
    postActions: Type.Optional(
      Type.Array(
        Type.Object(
          {
            kind: Type.Union([Type.Literal('attempt-commit'), Type.Literal('work-snapshot')]),
            operationId: uuid,
            stepTitle: text(1000),
            runs: Type.Optional(Type.Integer({ minimum: 1 })),
            ranAt: Type.Optional(timestamp),
            declared: Type.Optional(declaredPaths),
            waited: Type.Optional(
              Type.Object(
                {
                  branch: text(1000),
                  head: Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' }),
                  saved: declaredPaths,
                },
                closed,
              ),
            ),
            snapshot: Type.Optional(
              Type.Object({ disposition: securedWork, at: timestamp }, closed),
            ),
            state: Type.Union([
              Type.Literal('pending'),
              Type.Literal('done'),
              Type.Literal('failed'),
            ]),
            outcomes: Type.Optional(
              Type.Array(
                Type.Object(
                  {
                    action: text(100),
                    status: Type.Union([
                      Type.Literal('completed'),
                      Type.Literal('skipped'),
                      Type.Literal('failed'),
                    ]),
                    code: Type.Optional(text(100)),
                    gitMessage: Type.Optional(text(GIT_MESSAGE_MAX)),
                    commit: Type.Optional(
                      Type.Object(
                        {
                          sha: Type.Optional(
                            Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' }),
                          ),
                          documents: Type.Integer({ minimum: 0 }),
                          files: Type.Integer({ minimum: 0 }),
                          paths: Type.Optional(
                            Type.Array(text(AGENT_DIRTY_PATH_LENGTH_MAX), {
                              maxItems: AGENT_COMMITTED_PATHS_MAX,
                            }),
                          ),
                          truncated: Type.Optional(Type.Literal(true)),
                        },
                        closed,
                      ),
                    ),
                    by: Type.Optional(Type.Literal('owner')),
                    snapshot: Type.Optional(
                      Type.Object(
                        {
                          sha: Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' }),
                          base: Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' }),
                          files: Type.Integer({ minimum: 0 }),
                        },
                        closed,
                      ),
                    ),
                  },
                  closed,
                ),
                { maxItems: 20 },
              ),
            ),
            suspended: Type.Optional(
              Type.Object(
                {
                  work: Type.Optional(Type.Union([Type.Literal('commit'), securedWork])),
                  by: Type.Optional(
                    Type.Union([Type.Literal('owner'), Type.Literal('definition')]),
                  ),
                },
                closed,
              ),
            ),
            interrupted: Type.Optional(
              Type.Object(
                {
                  work: Type.Optional(Type.Union([Type.Literal('commit'), securedWork])),
                  by: Type.Union([Type.Literal('owner'), Type.Literal('definition')]),
                },
                closed,
              ),
            ),
            ownerCommits: Type.Optional(
              Type.Array(
                Type.Object(
                  {
                    operationId: uuid,
                    at: timestamp,
                    state: Type.Union([Type.Literal('pending'), Type.Literal('committed')]),
                    sha: Type.Optional(Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' })),
                    paths: Type.Array(text(AGENT_DIRTY_PATH_LENGTH_MAX), {
                      maxItems: AGENT_COMMITTED_PATHS_MAX,
                    }),
                  },
                  closed,
                ),
                { maxItems: 20 },
              ),
            ),
          },
          closed,
        ),
        { minItems: 1, maxItems: 10 },
      ),
    ),
    takeOver: Type.Optional(
      Type.Object(
        { actor: ActorSchema, at: timestamp, attempt: Type.Integer({ minimum: 2 }) },
        closed,
      ),
    ),
    interruption: Type.Optional(
      Type.Object(
        {
          state: Type.Union([Type.Literal('interrupting'), Type.Literal('interrupted')]),
          work: Type.Union([Type.Literal('none'), Type.Literal('commit'), securedWork]),
          stepTitle: text(1000),
          invocationId: uuid,
          judged: Type.Object(
            {
              declared: declaredPaths,
              ledger: Type.Array(text(AGENT_DIRTY_PATH_LENGTH_MAX), {
                maxItems: AGENT_DIRTY_PATHS_MAX,
              }),
            },
            closed,
          ),
          digest: sha256,
          undelivered: Type.Array(uuid, { maxItems: OWNER_MESSAGES_RECORDED_MAX }),
          decision: Type.Object(
            {
              requestDigest: sha256,
              actor: ActorSchema,
              at: timestamp,
              by: Type.Literal('owner'),
            },
            closed,
          ),
        },
        closed,
      ),
    ),
    inherited: Type.Optional(
      Type.Object(
        {
          fromAttemptId: uuid,
          disposition: securedWork,
          snapshot: Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' }),
          tier: Type.Union([Type.Literal('A'), Type.Literal('B')]),
          paths: declaredPaths,
        },
        closed,
      ),
    ),
    taskChanges: Type.Optional(
      Type.Array(
        Type.Object(
          {
            proposalId: uuid,
            invocationId: uuid,
            reason: text(AGENT_TASK_CHANGE_REASON_MAX_LENGTH),
            before: Type.String({ maxLength: AGENT_TASK_CHANGE_MAX_BYTES }),
            baseRevision: sha256,
            after: text(AGENT_TASK_CHANGE_MAX_BYTES),
            proposedAt: timestamp,
            state: Type.Union([
              Type.Literal('open'),
              Type.Literal('allowed'),
              Type.Literal('denied'),
              Type.Literal('outdated'),
              Type.Literal('replaced'),
              Type.Literal('closed'),
            ]),
            closedAt: Type.Optional(timestamp),
            actor: Type.Optional(ActorSchema),
            messageId: Type.Optional(uuid),
            noteId: Type.Optional(uuid),
          },
          closed,
        ),
        { maxItems: AGENT_TASK_CHANGES_MAX },
      ),
    ),
  },
  closed,
);

/**
 * The post actions are an ordered list: at most one `work-snapshot`, first, with what it does, and
 * after it the records commit marked with the same disposition that takes none of the agent's files.
 */
function hasValidPostActionOrder(actions: readonly AgentPostActionRecord[]): boolean {
  const snapshots = actions.filter((action) => action.kind === 'work-snapshot');
  if (snapshots.length === 0) {
    return actions.every((action) => action.snapshot === undefined);
  }

  const [first, second] = actions;
  const marker = second?.interrupted?.work ?? second?.suspended?.work;

  return (
    snapshots.length === 1 &&
    actions.length === 2 &&
    first === snapshots[0] &&
    first!.snapshot !== undefined &&
    second!.kind === 'attempt-commit' &&
    second!.snapshot === undefined &&
    (second!.declared ?? []).length === 0 &&
    marker === first!.snapshot.disposition &&
    // Nothing runs after an action that is not done.
    (first!.state === 'done' || second!.state === 'pending')
  );
}

export function invalidAgentAttemptJournal(): WorkflowError {
  return new WorkflowError(
    'WORKFLOW_STATE_CORRUPT',
    'The local journal of the agent attempt is not valid.',
  );
}

function hasFinishInputShape(input: unknown): boolean {
  try {
    assertFinishInputShape(input);

    return true;
  } catch {
    return false;
  }
}

/** Validates a journal read from or written to disk; anything else fails closed. */
export function parseAgentAttemptJournal(value: unknown, operationId: string): AgentAttemptJournal {
  if (!Value.Check(JournalSchema, value)) {
    throw invalidAgentAttemptJournal();
  }

  const journal = value as AgentAttemptJournal;
  const proposal = journal.proposal;
  const returnRequest = journal.returnRequest;
  const bound = (invocationId: string) =>
    journal.turns.some((turn) => turn.invocationId === invocationId);
  if (
    (returnRequest !== undefined &&
      (returnRequest.actor.class !== 'human' ||
        (returnRequest.state === 'refused') !== (returnRequest.refusal !== undefined))) ||
    (journal.dirtySet !== undefined && !bound(journal.dirtySet.invocationId)) ||
    (journal.takeOver !== undefined &&
      (journal.takeOver.actor.class !== 'human' ||
        journal.takeOver.attempt <= journal.attempt ||
        journal.proposal?.state === 'finalized' ||
        journal.proposal?.state === 'pending' ||
        journal.returnRequest?.state === 'applied' ||
        journal.returnRequest?.state === 'requested')) ||
    (journal.postActions !== undefined &&
      ((proposal?.state !== 'finalized' && journal.interruption?.state !== 'interrupted') ||
        journal.postActions.some(
          (action) =>
            action.operationId !== agentPostActionId(journal.operationId, action.kind) ||
            (action.state !== 'pending') !== (action.outcomes !== undefined) ||
            (action.state !== 'pending') !== (action.runs !== undefined) ||
            (action.suspended !== undefined && action.interrupted !== undefined),
        ) ||
        !hasValidPostActionOrder(journal.postActions)))
  ) {
    throw invalidAgentAttemptJournal();
  }

  // Only the owner decides the result, and an answer is `applied` once the run has its decision.
  const answer = journal.confirmation?.answer;
  if (
    answer !== undefined &&
    (answer.actor.class !== 'human' ||
      (answer.state === 'applied') !== (journal.confirmation?.state !== 'pending') ||
      (answer.state === 'needs-review' && answer.reason === undefined) ||
      (answer.decision === 'confirm') !== (answer.confirmsDigest !== undefined) ||
      (answer.decision === 'reject') !== (answer.feedback !== undefined))
  ) {
    throw invalidAgentAttemptJournal();
  }

  // Only the owner answers a proposed Task change, and one waits at a time.
  const changes = journal.taskChanges ?? [];
  if (
    changes.filter((change) => change.state === 'open').length > 1 ||
    changes.some(
      (change) =>
        !bound(change.invocationId) ||
        (change.state === 'open') !== (change.closedAt === undefined) ||
        ['allowed', 'denied', 'outdated'].includes(change.state) !==
          (change.actor?.class === 'human' && change.messageId !== undefined),
    )
  ) {
    throw invalidAgentAttemptJournal();
  }

  // An interrupt ends an open attempt that nothing else ended, and only the owner decides it; once
  // written, its commit is the attempt's one post action, labelled interrupted.
  const interruption = journal.interruption;
  if (
    interruption !== undefined &&
    (interruption.decision.actor.class !== 'human' ||
      !bound(interruption.invocationId) ||
      proposal?.state === 'finalized' ||
      proposal?.state === 'held' ||
      proposal?.state === 'pending' ||
      journal.returnRequest?.state === 'applied' ||
      journal.returnRequest?.state === 'requested' ||
      journal.takeOver !== undefined ||
      journal.confirmation !== undefined ||
      (interruption.state === 'interrupting') !== (journal.postActions === undefined) ||
      (journal.postActions ?? []).some(
        (action) => action.kind === 'attempt-commit' && action.interrupted === undefined,
      ))
  ) {
    throw invalidAgentAttemptJournal();
  }

  // A held proposal was judged (its work is what Confirm commits) and is what the suspension holds;
  // the suspension's decision is the owner's, and a confirmed one is published.
  const suspension = journal.suspension;
  const holding = suspension?.state === 'held' || suspension?.state === 'confirming';
  if (
    (proposal?.state === 'held') !== holding ||
    (proposal?.state === 'held' && proposal.judged === undefined) ||
    (suspension?.state === 'confirmed' && proposal?.state !== 'finalized') ||
    (suspension?.state === 'held' || suspension?.state === 'taken-over') !==
      (suspension !== undefined && suspension.decision === undefined) ||
    (suspension?.state === 'taken-over' &&
      (journal.takeOver === undefined || proposal?.state !== 'refused')) ||
    (suspension?.decision !== undefined && suspension.decision.actor.class !== 'human') ||
    (holding && (journal.takeOver !== undefined || journal.postActions !== undefined))
  ) {
    throw invalidAgentAttemptJournal();
  }

  if (
    journal.operationId !== operationId ||
    journal.actor.class !== 'agent' ||
    (proposal !== undefined &&
      (proposal.actor.class !== 'agent' ||
        (proposal.state === 'refused') !== (proposal.refusal !== undefined) ||
        !bound(proposal.invocationId) ||
        !hasFinishInputShape(proposal.input)))
  ) {
    throw invalidAgentAttemptJournal();
  }

  return journal;
}

export const AGENT_ATTEMPT_JOURNAL_KIND: JournalKind<AgentAttemptJournal> = {
  name: 'agent-attempt',
  label: 'Agent attempt',
  relativeDir: AGENT_ATTEMPT_RELATIVE_DIR,
  version: AGENT_ATTEMPT_JOURNAL_VERSION,
  maxBytes: AGENT_ATTEMPT_JOURNAL_MAX_BYTES,
  listingMaxFiles: 1000,
  parse: (_context, value, operationId) => parseAgentAttemptJournal(value, operationId),
  isSettled: isAttemptJournalSettled,
  errors: {
    invalid: invalidAgentAttemptJournal,
    unsupported: invalidAgentAttemptJournal,
    invalidOperationId: () =>
      new WorkflowError('WORKFLOW_INPUT_INVALID', 'An agent attempt id is a UUID.'),
    payloadUnprovable: (message) => new WorkflowError('WORKFLOW_STATE_CORRUPT', message),
  },
};

/**
 * The operation id of one post action of the attempt, derived from `(attemptId, kind)`: a UUID
 * (version 8) of their sha256, so every retry and restart names the same operation.
 */
export function agentPostActionId(attemptId: string, kind: AgentPostActionKind): string {
  return uuidOf(`agent-post-action:${attemptId}:${kind}`);
}

/** A UUID (version 8) of the sha256 of `seed`. */
export function uuidOf(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '8' + hex.slice(13, 16),
    variant + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

/**
 * The operation id of one run of a post action: the action's own id for its first run (and for a
 * run repeated after a crash before its record), a derived one for each retry after a recorded run,
 * so a retry is a new operation (its predecessor ended) and a restart is not.
 */
export function agentPostActionRunId(action: AgentPostActionRecord): string {
  return action.runs === undefined
    ? action.operationId
    : uuidOf(`agent-post-action-run:${action.operationId}:${String(action.runs)}`);
}

/** Whether the journal is the one of the attempt `step#attempt` of `subject`. */
export function sameAttempt(
  journal: AgentAttemptJournal,
  subject: WorkflowSubject,
  step: string,
  attempt: number,
): boolean {
  return (
    journal.step === step &&
    journal.attempt === attempt &&
    journal.subject.kind === subject.kind &&
    journal.subject.specId === subject.specId &&
    (journal.subject.kind !== 'task' ||
      (subject.kind === 'task' && journal.subject.taskId === subject.taskId))
  );
}
