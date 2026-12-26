import { isDeepStrictEqual } from 'node:util';

import { activeAttempt, findStep } from '@nevo/workflow';

import { WorkflowError } from '../../errors';
import {
  assertNotesAccounted,
  unaccountedNotes,
  unaccountedNotesMessage,
} from '../../notes/accounting';
import { readAgentNotes } from '../../notes/read';
import { unreadableNoteFilesCount, unreadableNoteFilesText } from '../../state/note-files';
import { finishDigest } from '../../operations/actors';
import { completes } from '../../operations/advance';
import { planFinish, type FinishStepInput } from '../../operations/finish';
import { executionTasks, isoNow, loadSubject } from '../../operations/loaded-execution';
import {
  agentAttemptBindingOf,
  type AgentActor,
  type ExecutionTask,
  type WorkflowSubject,
} from '../../state/model';
import {
  judgeAgentFinishChanges,
  resolveAgentFinishChanges,
  type AgentDeclaredChanges,
  type AgentFinishChanges,
} from '../boundary';
import { whitespaceCandidates, whitespaceOnlyMessage } from '../boundary/whitespace';
import type { AgentAttemptDependencies } from '../dependencies';
import { sameAttempt, type AgentAttemptJournal, type AgentFinishProposal } from '../journal/model';
import { delegatedWorkOf, type SuspensionWork } from '../../definitions/delegated-work';

/**
 * Who submits a proposal: the binding of the running Turn, built by the trusted Runtime from the
 * invocation (never from the agent's input).
 */
export interface AgentTurnIdentity {
  readonly attemptId: string;
  readonly invocationId: string;
  readonly actor: AgentActor;
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
}

export interface ProposeAgentFinishInput {
  readonly turn: AgentTurnIdentity;
  /** The agent's finish input: result, feedback, artifacts and, for a producing step, its drafts. */
  readonly input: FinishStepInput['input'];
  /**
   * The files outside the Engine's folders the attempt changed (`changes.paths`, B3 rule 4): an
   * explicit list must equal the changed files (an empty one declares none); absent, the Engine takes
   * the changed files it detects.
   */
  readonly changes?: AgentDeclaredChanges;
  /**
   * An escalating result only: what the agent proposes for its uncommitted work (#328). Applied
   * without the owner when the transition delegates it (`work.delegated`); otherwise the owner's
   * Confirm starts from it.
   */
  readonly work?: SuspensionWork;
}

/** An informational notice of a finish proposal; it never refuses it. */
export interface AgentFinishNotice {
  /**
   * `whitespace-only`: accepted files whose change is only whitespace or line endings (`paths`);
   * `notes-unaccounted`: open notes given to the Task that nobody said the outcome of yet;
   * `notes-left-open`: the result completes the Specification with notes open (its workflow allows it).
   */
  readonly code: 'whitespace-only' | 'notes-unaccounted' | 'notes-left-open';
  readonly paths: readonly string[];
  readonly message: string;
}

export interface ProposeAgentFinishResult {
  /**
   * `recorded`: the attempt's first proposal; `replaced`: it replaced a different proposal that was
   * not finalized; `replayed`: the same proposal again, the recorded one is returned unchanged.
   */
  readonly kind: 'recorded' | 'replaced' | 'replayed';
  readonly proposal: AgentFinishProposal;
  /**
   * The changed files the proposal carries (what the attempt commit takes besides SpecFlow's own
   * files), `declared` by the agent or `detected`; `gitEnabled: false` when nothing is detected,
   * judged or committed.
   */
  readonly changes: {
    readonly source: 'declared' | 'detected';
    readonly paths: readonly string[];
    readonly gitEnabled: boolean;
  };
  readonly notices: readonly AgentFinishNotice[];
  /**
   * The proposal takes an escalating transition: once the Turn ends it suspends the Task and
   * escalates to the Specification instead of moving on; with work and Git on, it waits for the
   * owner's Confirm or Reject (nothing is committed before a Confirm).
   */
  readonly escalates?: true;
  /**
   * An escalating proposal: what the agent proposed for its work, and the disposition the workflow
   * applies without the owner when the Turn ends with work (absent: the owner decides).
   */
  readonly work?: { readonly proposed?: SuspensionWork; readonly applies?: SuspensionWork };
}

function mismatch(message: string): never {
  throw new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', message);
}

/**
 * Record the agent's finish proposal for its own attempt (D12). The input is validated completely at
 * submission with the rules of an owner's finish (`planFinish`: legal transition, feedback, exit
 * gates, open Tasks, draft conflicts), with what only the owner decides (D17,
 * `WORKFLOW_OWNER_DECISION_REQUIRED`), with a statement about each note in the Task's work when the
 * result completes the Task (`WORKFLOW_NOTES_UNACCOUNTED`) and with the attribution of the checkout's uncommitted work
 * against the declared `changes` (B6, B3: `judgeAgentFinishChanges`); a refusal throws its
 * reasons to the agent and records nothing. With no `changes` the proposal carries the changed files
 * the Engine detects (the set an explicit list must equal); the result names the files it carries,
 * with an informational notice of those whose change is only whitespace or line endings.
 * The proposal is not a transition: nothing in the execution store changes until it is finalized.
 *
 * Deduplicated by the finish digest: the same proposal again returns the recorded one (pending or
 * finalized); a different one, or the same one after its finalize refused it, is validated again and
 * replaces it while it is not finalized. Only the attempt's current Turn submits, while its
 * execution claim is dispatched (the `turn` admission): a call of a stopped or replaced invocation is
 * refused, and so is any proposal once the owner returned the step during the attempt or took it
 * over (`WORKFLOW_ATTEMPT_MISMATCH`, D19).
 */
export async function proposeAgentFinish(
  dependencies: AgentAttemptDependencies,
  request: ProposeAgentFinishInput,
): Promise<ProposeAgentFinishResult> {
  const { turn, input } = request;
  const { workflow } = dependencies;
  const work = request.work;
  assertWorkShape(work);

  const { kind, proposal, resolved, workspaceId, escalation, notes, openNotesLeft } =
    await workflow.serialize(async () => {
      // Resolved before the replay check: with none declared, the same input with other changed files
      // is another proposal.
      const { journal, resolved } = await admittedFinish(dependencies, request);
      const changes = resolved.paths.length === 0 ? undefined : { paths: resolved.paths };
      const section = { resolved, workspaceId: journal.workspaceId };
      const requestDigest = finishDigest({ step: turn.step, attempt: turn.attempt, input });
      const recorded = journal.proposal;
      // A refused proposal is judged again when it is submitted again: what refused it may have changed.
      if (
        recorded !== undefined &&
        recorded.state !== 'refused' &&
        recorded.requestDigest === requestDigest &&
        isDeepStrictEqual(recorded.changes, changes) &&
        recorded.work === work &&
        isDeepStrictEqual(recorded.actor, turn.actor)
      ) {
        const replayed = await workflow.store.read(turn.subject.specId);

        return {
          kind: 'replayed' as const,
          proposal: recorded,
          ...section,
          escalation: escalationIn(workflow, replayed, turn, recorded.transition),
          notes: undefined,
          openNotesLeft: undefined,
        };
      }

      const { snapshot, plan, notes } = await judgedFinish(workflow, request, journal, resolved);
      const proposal: AgentFinishProposal = {
        requestDigest,
        invocationId: turn.invocationId,
        actor: turn.actor,
        input,
        ...(changes !== undefined ? { changes } : {}),
        transition: plan.transition,
        ...(work !== undefined ? { work } : {}),
        ...taskHoldsOf(executionTasks(workflow.catalogue, snapshot).tasks, input.taskDecisions),
        submittedAt: isoNow(workflow),
        state: 'pending',
      };
      await dependencies.journal.publish({ ...journal, proposal });

      return {
        kind: recorded ? ('replaced' as const) : ('recorded' as const),
        proposal,
        ...section,
        escalation: escalationIn(workflow, snapshot, turn, plan.transition),
        notes,
        openNotesLeft: plan.result.openNotesLeft,
      };
    });

  return {
    kind,
    proposal,
    changes: {
      source: resolved.source,
      paths: proposal.changes?.paths ?? [],
      gitEnabled: resolved.facts !== undefined,
    },
    // Outside the control lock: informational, read from the checkout as the proposal judged it.
    notices: [
      ...(await finishNotices(dependencies, workspaceId, resolved)),
      ...(notes !== undefined
        ? [{ code: 'notes-unaccounted' as const, paths: [], message: notes }]
        : []),
      ...(openNotesLeft !== undefined
        ? [
            {
              code: 'notes-left-open' as const,
              paths: [],
              message: `The Specification completes with ${String(openNotesLeft)} open ${openNotesLeft === 1 ? 'note' : 'notes'}; the workflow allows it and nothing is closed. Name them in the summary.`,
            },
          ]
        : []),
    ],
    ...(escalation !== undefined
      ? {
          escalates: true as const,
          work: {
            ...(proposal.work !== undefined ? { proposed: proposal.work } : {}),
            ...workApplied(escalation.delegated, proposal.work),
          },
        }
      : {}),
  };
}

/**
 * Judge a finish exactly as {@link proposeAgentFinish} would, and record nothing: it throws the same
 * refusals. A proposal already recorded is no shortcut, as what the caller is about to change may
 * change the answer.
 */
export async function judgeAgentFinish(
  dependencies: AgentAttemptDependencies,
  request: ProposeAgentFinishInput,
): Promise<void> {
  assertWorkShape(request.work);
  await dependencies.workflow.serialize(async () => {
    const { journal, resolved } = await admittedFinish(dependencies, request);
    await judgedFinish(dependencies.workflow, request, journal, resolved);
  });
}

function assertWorkShape(work: SuspensionWork | undefined): void {
  if (work !== undefined && work !== 'commit' && work !== 'set-aside' && work !== 'discard') {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'Say what happens to your work: --work commit, set-aside or discard.',
    );
  }
}

/** The admission of a finish by the attempt's current Turn, with the changed files it answers for. */
async function admittedFinish(
  dependencies: AgentAttemptDependencies,
  { turn, changes }: ProposeAgentFinishInput,
): Promise<{ readonly journal: AgentAttemptJournal; readonly resolved: AgentFinishChanges }> {
  const declared = declaredPaths(changes);
  const journal = await dependencies.journal.read(turn.attemptId);
  // A late proposal of an attempt the owner returned or took over is refused as such, whether or
  // not its Turn's claim still admits it.
  assertOwnerHasNotEnded(journal, turn);
  await dependencies
    .admission({ operationId: turn.invocationId, form: 'turn' })
    .admitWrite({ specId: turn.subject.specId });
  assertCurrentTurn(journal, turn);

  return {
    journal,
    resolved: await resolveAgentFinishChanges(dependencies, journal.workspaceId, declared),
  };
}

/** Every rule of an admitted finish, judged on the state now; nothing is written. */
async function judgedFinish(
  workflow: AgentAttemptDependencies['workflow'],
  { turn, input, work }: ProposeAgentFinishInput,
  journal: AgentAttemptJournal,
  resolved: AgentFinishChanges,
) {
  if (journal.proposal?.state === 'finalized') {
    mismatch(
      `The attempt ${turn.step}#${String(turn.attempt)} was finalized with another proposal.`,
    );
  }

  const snapshot = await workflow.store.read(turn.subject.specId);
  const run = loadSubject(workflow.catalogue, snapshot, turn.subject).run;
  const position = run.position;
  if (
    position.state !== 'active' ||
    position.step !== turn.step ||
    position.attempt !== turn.attempt ||
    agentAttemptBindingOf(activeAttempt(run))?.attemptId !== turn.attemptId
  ) {
    mismatch(`The attempt ${turn.step}#${String(turn.attempt)} is not active any more.`);
  }

  const plan = await planFinish(
    workflow,
    snapshot,
    { subject: turn.subject, step: turn.step, attempt: turn.attempt, input, actor: turn.actor },
    { agentProposal: true },
  );
  if (plan.kind !== 'planned') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'An active attempt replayed a finish.');
  }

  // B6 and B3: the attempt's uncommitted work must be attributable as the proposal declares it.
  judgeAgentFinishChanges(resolved);
  if (work !== undefined) {
    assertWorkProposal(
      work,
      escalationIn(workflow, snapshot, turn, plan.transition) !== undefined,
      resolved,
    );
  }

  return {
    snapshot,
    plan,
    notes: await judgedTaskNotes(workflow, snapshot, turn, plan.transition),
  };
}

/**
 * The open notes given to the attempt's Task, judged at submission: a result that completes the Task
 * is refused while one in its work has no statement; the rest are told in the answer (the returned
 * message). A result that escalates leaves the Task unfinished, so nothing is asked.
 */
async function judgedTaskNotes(
  workflow: AgentAttemptDependencies['workflow'],
  snapshot: Awaited<ReturnType<AgentAttemptDependencies['workflow']['store']['read']>>,
  turn: ProposeAgentFinishInput['turn'],
  transitionId: string,
): Promise<string | undefined> {
  const { subject } = turn;
  if (subject.kind !== 'task') {
    return undefined;
  }

  const { definition } = loadSubject(workflow.catalogue, snapshot, subject);
  const transition = findStep(definition, turn.step)?.transitions.find(
    ({ id }) => id === transitionId,
  );
  if (transition === undefined || transition.annotations.escalate === true) {
    return undefined;
  }

  const completing = completes(transition.target);
  // A file that does not read back stops no Task: it holds the Specification's completion, and its
  // note comes back to the owner once the file is repaired. The answer names it.
  const { entries, unreadable } = await readAgentNotes(workflow.store, subject.specId, snapshot);
  const notes = unaccountedNotes(entries, subject.taskId);
  if (completing) {
    assertNotesAccounted(subject.specId, subject.taskId, notes);
  }

  const messages = [
    unaccountedNotesMessage(subject.specId, subject.taskId, notes, completing),
    unreadable.length > 0
      ? `${unreadableNoteFilesCount(unreadable)}, so they were not checked: ${unreadableNoteFilesText(unreadable)}. Leave the repair to the owner.`
      : undefined,
  ].filter((message) => message !== undefined);

  return messages.length > 0 ? messages.join('\n') : undefined;
}

/** The proposal's `taskHolds`: the holds its Task decisions are made against. */
function taskHoldsOf(
  tasks: readonly ExecutionTask[],
  decisions: ProposeAgentFinishInput['input']['taskDecisions'] = [],
): Pick<AgentFinishProposal, 'taskHolds'> {
  const decided = new Set(decisions.map((decision) => decision.taskId));
  const holds = tasks.flatMap(({ taskId, holds }) =>
    holds !== undefined && decided.has(taskId) ? [[taskId, holds] as const] : [],
  );

  return holds.length > 0 ? { taskHolds: Object.fromEntries(holds) } : {};
}

/**
 * The escalation of the transition the proposal takes, read from the run's pinned definition, with
 * the dispositions it delegates (`work.delegated`); `undefined` when it does not escalate.
 */
function escalationIn(
  workflow: AgentAttemptDependencies['workflow'],
  snapshot: Awaited<ReturnType<AgentAttemptDependencies['workflow']['store']['read']>>,
  turn: ProposeAgentFinishInput['turn'],
  transitionId: string,
): { readonly delegated: readonly SuspensionWork[] } | undefined {
  const { definition } = loadSubject(workflow.catalogue, snapshot, turn.subject);
  const annotations = findStep(definition, turn.step)?.transitions.find(
    (transition) => transition.id === transitionId,
  )?.annotations;

  return annotations?.escalate === true
    ? { delegated: annotations.work?.delegated ?? [] }
    : undefined;
}

function workApplied(
  delegated: readonly SuspensionWork[],
  proposed: SuspensionWork | undefined,
): { readonly applies?: SuspensionWork } {
  const applies = delegatedWorkOf(delegated, proposed);

  return applies !== undefined ? { applies } : {};
}

/**
 * A proposed disposition needs an escalating result and Git on (nothing is committed or secured
 * otherwise), and set-aside or discard need changed files of the agent's to secure.
 */
function assertWorkProposal(
  work: SuspensionWork,
  escalates: boolean,
  resolved: AgentFinishChanges,
): void {
  if (!escalates) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      '--work is only for an escalating result: a finish that moves on commits your work with this attempt. Leave --work out, or name an escalating --result.',
    );
  }

  if (resolved.facts === undefined) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      'This project does not use Git: SpecFlow commits, sets aside or discards nothing, so there is no work to decide on. Leave --work out.',
    );
  }

  if (work !== 'commit' && resolved.paths.length === 0) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `You changed no file outside SpecFlow, so there is nothing to ${work === 'set-aside' ? 'set aside' : 'discard'} (SpecFlow's documents are always committed). Leave --work out, or use --work commit.`,
    );
  }
}

/**
 * The declared paths, `undefined` when the request declares none (the Engine takes the detected set);
 * the shape of each is checked when they are resolved.
 */
function declaredPaths(changes: AgentDeclaredChanges | undefined): readonly string[] | undefined {
  if (changes !== undefined && !Array.isArray(changes.paths)) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'The declared changes list their paths.');
  }

  return changes?.paths;
}

/** The informational notices of an accepted proposal: its whitespace-only changed files. */
async function finishNotices(
  dependencies: AgentAttemptDependencies,
  workspaceId: string,
  resolved: AgentFinishChanges,
): Promise<readonly AgentFinishNotice[]> {
  const candidates = whitespaceCandidates(resolved.facts, resolved.paths);
  let paths: readonly string[] = [];
  try {
    paths =
      candidates.length > 0
        ? await dependencies.boundary.whitespaceOnly(workspaceId, candidates)
        : [];
  } catch {
    // A notice never refuses or fails a recorded proposal.
  }

  return paths.length > 0
    ? [{ code: 'whitespace-only', paths, message: whitespaceOnlyMessage(paths) }]
    : [];
}

/**
 * The owner returned the step during the attempt (the request is recorded, or applied) or took the
 * attempt over: the agent's proposal is refused (D19), `WORKFLOW_ATTEMPT_MISMATCH`.
 */
export function assertOwnerHasNotEnded(
  journal: AgentAttemptJournal | undefined,
  turn: AgentTurnIdentity,
): void {
  if (!journal || !sameAttempt(journal, turn.subject, turn.step, turn.attempt)) {
    return;
  }

  const name = `${turn.step}#${String(turn.attempt)}`;
  if (journal.takeOver !== undefined) {
    mismatch(`The owner took the attempt ${name} over; it takes no proposal any more.`);
  }

  const returned = journal.returnRequest?.state;
  if (returned === 'requested' || returned === 'applied') {
    mismatch(
      `The owner returned the step during the attempt ${name}; it takes no proposal any more.`,
    );
  }
}

/** The journal is the attempt's, and the Turn submitting is its current one. */
export function assertCurrentTurn(
  journal: AgentAttemptJournal | undefined,
  turn: AgentTurnIdentity,
): asserts journal is AgentAttemptJournal {
  if (!journal || !sameAttempt(journal, turn.subject, turn.step, turn.attempt)) {
    mismatch(`No Turn is bound to the attempt ${turn.step}#${String(turn.attempt)}.`);
  }

  if (journal.turns.at(-1)?.invocationId !== turn.invocationId) {
    mismatch('This Turn of the attempt was stopped or replaced; it cannot submit a proposal.');
  }

  if (!isDeepStrictEqual(journal.actor, turn.actor)) {
    mismatch('The attempt is worked on by another agent; this Turn cannot submit its proposal.');
  }
}

/** The attempt's local journal (its Turns and its proposal), lock-free; `undefined` when none. */
export function readAgentAttempt(
  dependencies: Pick<AgentAttemptDependencies, 'journal'>,
  attemptId: string,
): Promise<AgentAttemptJournal | undefined> {
  return dependencies.journal.read(attemptId);
}
