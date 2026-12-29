import { AGENT_OWNER_NOTE_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import { activeAttempt } from '@nevo/workflow';
import { isDeepStrictEqual } from 'node:util';

import { WorkflowError } from '../errors';
import { assertActorShape } from '../input-schema';
import { isoNow, loadSubject, ofSubject } from '../operations/loaded-execution';
import {
  startSpecificationInSection,
  startTaskInSection,
  type ExpectedPosition,
  type StartOptions,
  type StartResult,
} from '../operations/start';
import type { AgentStepContext } from '../operations/agent-step-context';
import type { StepContext } from '../operations/step-context';
import {
  agentAttemptBindingOf,
  type AgentActor,
  type AgentAttemptBinding,
  type WorkflowRun,
  type WorkflowSubject,
} from '../state/model';
import {
  chosenCandidate,
  continuesInterrupted,
  type SessionSelection,
} from '../continuation/sessions';
import type { WorkflowDefinition, WorkStep } from '../definitions/model';
import { assertNoAttemptCommitWait } from '../attempt-commit-admission';
import {
  configurationOf,
  recordTurnConfiguration,
  workStepOf,
  type AppliedTurnSettings,
  type TurnConfiguration,
} from './attempt-configuration';
import { admitAgentTurn, assertOwnerStateCommitted } from './boundary';
import { assertAnswersApplied } from './confirmation/answer';
import {
  agentContextInSection,
  resolveStepProfile,
  stepContextInSection,
  stepNotesInSection,
  agentProfileProblem,
} from './context/read';
import { withAttemptCommits } from './context/attempt-commits';
import { PRIOR_WORK_BRIEF_LIMITS } from '../operations/prior-work';
import type { AgentAttemptDependencies } from './dependencies';
import {
  AGENT_ATTEMPT_JOURNAL_VERSION,
  AGENT_ATTEMPT_TURNS_MAX,
  pendingAgentOwnerMessages,
  type AgentAttemptJournal,
  type AgentInheritedWork,
  type AgentTurnBinding,
} from './journal/model';
import {
  applyPendingRestore,
  pendingRestoreOf,
  planPendingRestore,
  restoredWorkOf,
  settleRestore,
  withRestoredFiles,
  type PendingRestore,
} from './work-snapshot/restore';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;

export interface StartAgentAttemptInput {
  readonly subject: WorkflowSubject;
  /** The Specification's archetype; used only by the first start of a Specification run. */
  readonly archetype?: string;
  /** For a Task's first start: the workflow revision the owner was shown (`startTaskExecution`). */
  readonly expectedWorkflowRevision?: string;
  /** From the trusted Runtime binding; the attempt is worked on and resumed only by its Session. */
  readonly actor: AgentActor;
  /**
   * The position the owner asked the agent to work on: a new attempt of `step`, (Continue) the
   * active attempt `step#attempt`, or (Hand to agent, `handOver`) a new attempt after the owner's
   * active attempt `step#attempt`, which ends handed to the agent. A stale one refuses before
   * anything is written.
   */
  readonly expected: ExpectedPosition;
  /** The registered checkout the attempt works in. */
  readonly workspaceId: string;
  /**
   * The Turn about to be dispatched: its Runtime invocation and Session Turn ids, and the digest of
   * the request that binds it (sha256 hex), recorded on the Turn.
   */
  readonly turn: {
    readonly invocationId: string;
    readonly turnId: string;
    readonly requestDigest?: string;
    /** The owner's note sent with the Turn, recorded on it (`AgentTurnBinding.ownerNote`). */
    readonly ownerNote?: string;
    /**
     * The attempt's pending owner messages (`pendingAgentOwnerMessages`) this Turn's request carries,
     * by id, in order: recorded `delivered` in this Turn when it is bound, so no later Turn sends them
     * again.
     */
    readonly ownerMessages?: readonly string[];
  };
  /**
   * The launch of a new attempt (D18): the Session it works in (a new one, or an existing one the
   * step's Session choices offer, ADR 0030) and the chosen effort. Absent: a new Session.
   */
  readonly launch?: {
    readonly session: SessionSelection;
    readonly effort?: string;
  };
  /** What the Runtime starts the Turn with, recorded with the attempt (`recordTurnConfiguration`). */
  readonly applied?: AppliedTurnSettings;
  /**
   * Asked once more whether a new attempt is still wanted: before the owner's workflow state is
   * committed for it, and after every check, right before anything of the attempt is written. A
   * rejection refuses the start with that error and nothing is written. The second time it runs in the
   * control lock, so it must be quick and must not take that lock. Continue never asks it.
   */
  readonly stillWanted?: () => Promise<void>;
}

export interface StartAgentAttemptResult {
  readonly kind: 'started' | 'resumed';
  readonly subject: WorkflowSubject;
  /**
   * The step context the Turn is briefed with, its agent data included: read in the start's section,
   * so its Task context digest is the one recorded on the attempt (a new attempt) and on the Turn.
   */
  readonly context: StepContext & { readonly agent: AgentStepContext };
  /** The attempt's binding, as recorded on the attempt. */
  readonly binding: AgentAttemptBinding;
}

/** The start's own checks passed (the probe before the owner's commit): nothing was written. */
class StartChecked extends Error {}

function invalidInput(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

function assertBindingInput(input: StartAgentAttemptInput): void {
  assertActorShape(input.actor);
  if (input.actor.class !== 'agent' || !input.actor.details.sessionId) {
    throw new WorkflowError(
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      'An agent attempt is worked on by an agent in a Session.',
    );
  }

  if (!UUID.test(input.workspaceId) || !UUID.test(input.turn.invocationId)) {
    invalidInput('The workspace and the invocation of an agent attempt are UUIDs.');
  }

  if (!input.turn.turnId || input.turn.turnId.length > 200) {
    invalidInput('The Turn of an agent attempt has an id of at most 200 characters.');
  }

  if (input.turn.requestDigest !== undefined && !SHA256.test(input.turn.requestDigest)) {
    invalidInput('The request digest of an agent Turn is a sha256 hex digest.');
  }

  if (
    input.turn.ownerNote !== undefined &&
    (input.turn.ownerNote.length === 0 || input.turn.ownerNote.length > AGENT_OWNER_NOTE_MAX_LENGTH)
  ) {
    invalidInput(
      `The owner's note to an agent has 1 to ${String(AGENT_OWNER_NOTE_MAX_LENGTH)} characters.`,
    );
  }
}

/**
 * A new attempt works only in a Session the step's Session choices allow (ADR 0030), judged in the
 * start's section on the run as it is, so a choice made on an older reading never lands: a new
 * Session is one no attempt of the run worked in, a continued one is a candidate the archetype's
 * policy allows, run by its own provider. What only the Runtime knows (the Session
 * exists, is idle, its provider is ready) the Runtime judged before.
 */
function assertSessionAllowed(
  catalogue: AgentAttemptDependencies['workflow']['catalogue'],
  step: WorkStep,
  before: { readonly run: WorkflowRun; readonly definition: WorkflowDefinition },
  input: StartAgentAttemptInput,
): void {
  const selection: SessionSelection = input.launch?.session ?? { kind: 'fresh' };
  const { sessionId, provider } = input.actor.details;
  const refuse = (message: string): never => {
    throw new WorkflowError('WORKFLOW_EXECUTOR_NOT_ALLOWED', message);
  };

  if (selection.kind === 'fresh') {
    if (before.run.attempts.some((record) => sessionOf(record) === sessionId)) {
      refuse('A new Session was asked for, but an attempt of this run worked in this one already.');
    }

    return;
  }

  if (selection.sessionId !== sessionId) {
    refuse('The agent of the attempt works in another Session than the one chosen.');
  }

  if (continuesInterrupted(before.run, step.id)) {
    refuse('A continuation of an interrupted attempt starts in a new Session.');
  }

  const archetype = catalogue.archetype(step.annotations.archetype ?? '');
  const candidate = archetype ? chosenCandidate(before.run, archetype, selection) : undefined;
  if (!candidate) {
    return refuse(`The Session ${selection.sessionId} is not one this step may continue.`);
  }

  if (candidate.refusal !== undefined) {
    return refuse(
      `The agent role "${archetype!.id}" may not work in the Session ${selection.sessionId} (its session policy).`,
    );
  }

  if (candidate.provider !== provider) {
    refuse('A continued Session keeps its own agent.');
  }
}

const sessionOf = (record: WorkflowRun['attempts'][number]): string | undefined =>
  record.actor?.class === 'agent' ? record.actor.details.sessionId : undefined;

/**
 * Start an agent attempt (agent step execution), or continue the active one with a new Turn (`expected` names
 * it). Runs before any Session, claim or provider process exists: a subject that is not ready, a
 * stale expected position or a step whose executors do not include `agent` refuses with nothing
 * written, and so does a checkout whose baseline the Engine cannot attribute (`admitAgentTurn`:
 * `WORKFLOW_DIRTY_BASELINE` for a new attempt, `WORKFLOW_BASELINE_CHANGED` for Continue). A new
 * attempt is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` while an attempt of the Specification waits
 * for its commit, and every Turn `WORKFLOW_ANSWER_SAVED` while a saved answer of the owner in the
 * checkout has to be applied first (ADR 0049); once the start's own checks passed (with nothing written, the baseline included:
 * the owner's workflow state the start does not commit refuses `WORKFLOW_OWNER_STATE_UNCOMMITTED`) it
 * commits the owner's own workflow state of the subject (`afterOwnerChange` with the owner's
 * operations on the subject's run record, `ownerStartCommit`; #259); what that commit left (held,
 * failed) refuses `WORKFLOW_OWNER_STATE_UNCOMMITTED`. In one `serialize` section the attempt's local
 * journal records the binding of the Turn, then the ordinary start records the attempt with its own
 * binding (`AgentAttemptBinding`, committed with the run). In this order an attempt of a run always
 * has a journal in the Project that started it: a crash after both leaves a bound Turn that was never
 * sent, which the same request or Continue sends. A crash between the two leaves a journal no run
 * names; nothing was started, and a repeat of the request takes that journal over
 * ({@link attemptIdOf}).
 *
 * Hand to agent (`expected.handOver`) is the same start of a new attempt from the owner's active
 * attempt `step#attempt`: the core's take-over ends it `taken-over` and activates the agent's attempt
 * in one change. Before the owner's commit, anything uncommitted besides the owner's workflow state
 * refuses `WORKFLOW_OWNER_WORK_UNCOMMITTED` (the agent's attempt would take the owner's work as its
 * own), and so does a start, a refused hand writes and commits nothing.
 *
 * Every write is refused while an agent execution claim is unsettled, the previous Turn's included,
 * so a Turn is bound only once the one before it settled.
 */
export async function startAgentAttempt(
  dependencies: AgentAttemptDependencies,
  input: StartAgentAttemptInput,
): Promise<StartAgentAttemptResult> {
  assertBindingInput(input);
  // One operation (like finalize): the Project Home is proved with Git once, at the first lock
  // admission, and the start's Specification lookups, the owner's commit and its sections reuse
  // that proof instead of resolving the Project Home again for each lookup.
  const operation = dependencies.workflow.operation ?? ((work) => work());

  return operation(() => startInOperation(dependencies, input));
}

async function startInOperation(
  dependencies: AgentAttemptDependencies,
  input: StartAgentAttemptInput,
): Promise<StartAgentAttemptResult> {
  const { subject } = input;
  // The start's own store change is the attempt's, made for its first Turn: its ledger entries name
  // that Turn, so the attempt commit takes them with the rest of the attempt (D15).
  const workflow = {
    ...dependencies.workflow,
    store: dependencies.attributedStore(input.turn.invocationId),
  };

  // A new attempt: a start, or Hand to agent (the owner's attempt ends, the agent's starts).
  const handOver = input.expected.handOver === true;
  const fresh = input.expected.attempt === undefined || handOver;
  const runStart = (options: Omit<StartOptions, 'actor' | 'expected'>) => {
    const common = { actor: input.actor, expected: input.expected, ...options };
    if (subject.kind === 'task') {
      return startTaskInSection(workflow, {
        ...common,
        specId: subject.specId,
        taskId: subject.taskId,
        ...(input.expectedWorkflowRevision !== undefined
          ? { expectedWorkflowRevision: input.expectedWorkflowRevision }
          : {}),
      });
    }

    if (input.archetype === undefined) {
      invalidInput('The first start of a Specification run names its archetype.');
    }

    return startSpecificationInSection(workflow, {
      ...common,
      specId: subject.specId,
      archetype: input.archetype,
    });
  };

  const attemptId = fresh ? await attemptIdOf(dependencies, input) : dependencies.newId();
  if (fresh) {
    // A new attempt starts from a checkout where SpecFlow's workflow state of the Specification is
    // committed (D15): never while another attempt's commit waits (the store refuses it too). The
    // owner's own workflow state of the subject is committed by the owner's commit first, so the
    // agent's start and work never write into it; any other uncommitted workflow state refuses the
    // start (the owner commits it from Repository). That commit is made only for a start that would
    // be admitted: the start's own checks (expected position, actor, Task readiness, context, entry
    // gates, the baseline) run first, in their section, with nothing written.
    await assertNoAttemptCommitWait(dependencies.workflow.holds, subject.specId);
    await workflow
      .serialize(() =>
        runStart({
          // The baseline is judged here, before the owner's commit, so nothing is committed for a
          // refused start: Hand to agent refuses the owner's own work in the step
          // (`WORKFLOW_OWNER_WORK_UNCOMMITTED`), every new attempt the owner's workflow state its
          // commit does not take (`WORKFLOW_OWNER_STATE_UNCOMMITTED`).
          admit: async (step, before) => {
            await assertAnswersApplied(dependencies, input.workspaceId);
            assertSessionAllowed(workflow.catalogue, step, before, input);
            // Secured work the owner asked to restore (ADR 0037) must restore cleanly, or the
            // start is refused before the owner's commit, with the work still secured.
            const { pending, restoring } = await restoreAtStart(dependencies, input, before.run);
            if (restoring) {
              await planPendingRestore(restoring);
            }

            await admitAgentTurn(dependencies, {
              subject,
              workspaceId: input.workspaceId,
              expected: input.expected,
              ...(pending ? { inherited: pending.manifest.paths } : {}),
            });

            // A profile the agent could not read refuses here, before the owner's commit.
            await resolveStepProfile(
              workflow.catalogue,
              restoring ? withRestoredFiles(dependencies.context, restoring) : dependencies.context,
              subject.specId,
              step,
            );

            await input.stillWanted?.();

            throw new StartChecked();
          },
        }),
      )
      .catch((error: unknown) => {
        if (!(error instanceof StartChecked)) {
          throw error;
        }
      });
    // The start commits only the owner's own workflow state of the subject (its operations on the
    // subject's run record, with what travels with them; #259): never another subject's, never an
    // agent's, never the owner's drafts another operation wrote. What else is uncommitted refused
    // the start above.
    const own = await dependencies.ownerStartCommit(input.workspaceId, subject);
    await dependencies.workflow.postActions?.afterOwnerChange?.({
      subject,
      operationIds: own.operationIds,
      phrase: handOver
        ? `save the workflow state before ${input.expected.step}${ofSubject(subject)} is handed to an agent`
        : `save the workflow state before an agent runs ${input.expected.step}${ofSubject(subject)}`,
    });
  }

  return workflow.serialize(async () => {
    let agent: AgentStepContext | undefined;
    let applied: TurnConfiguration | undefined;
    let restored:
      { readonly pending: PendingRestore; readonly inherited: AgentInheritedWork } | undefined;
    const started: StartResult = await runStart({
      // Once the start's own checks passed and before anything is written: the Turn must start from
      // a baseline the Engine can attribute (B3), with the owner's workflow state committed, and the
      // agent context is read, once. The brief is rendered from it and its digest is recorded, so
      // what the attempt and its Turn record is what the agent is briefed with.
      async admit(step, before) {
        await assertAnswersApplied(dependencies, input.workspaceId);
        if (fresh) {
          assertSessionAllowed(workflow.catalogue, step, before, input);
        }

        // The secured work the owner asked to restore comes back before the agent runs (ADR
        // 0037); a start that recorded it already (a crash before its ref was deleted) only
        // deletes the ref. Every refusal of the start runs first, with the restore planned and
        // nothing written (the baseline judged with the files as they come back, the owner's
        // workflow state, the agent context, the write admission); the files are written last,
        // so a refused start leaves the checkout as it was and the work still secured.
        const { pending, restoring } = await restoreAtStart(dependencies, input, before.run);
        if (restoring) {
          await planPendingRestore(restoring);
        }

        const facts = await admitAgentTurn(dependencies, {
          subject,
          workspaceId: input.workspaceId,
          expected: input.expected,
          ...(restoring ? { inherited: restoring.manifest.paths } : {}),
        });
        if (fresh) {
          assertOwnerStateCommitted(
            facts,
            await dependencies.ownerWorkflowState(input.workspaceId, subject.specId),
          );
        }

        // The agent reads its profile after the restore, so that text is briefed and recorded.
        const source = restoring
          ? withRestoredFiles(dependencies.context, restoring)
          : dependencies.context;
        agent = await agentContextInSection(workflow, source, subject, step);
        applied = await configurationOf(
          workflow.catalogue,
          source,
          subject,
          step,
          agent.profile,
          input.applied,
        );
        if (fresh) {
          // Nothing below refuses for a reason of its own: from here on the attempt is written.
          await input.stillWanted?.();
        }

        if (pending && !restoring) {
          await settleRestore(pending);
        } else if (restoring) {
          // The store's own write admission, checked again by the write itself: a claim that
          // would refuse it refuses before the files come back.
          await dependencies.admission(undefined).admitWrite({ specId: subject.specId });
          restored = {
            pending: restoring,
            inherited: await applyPendingRestore(dependencies, input.workspaceId, restoring),
          };
        }

        const contextDigest = agent.taskContext?.digest;
        const attemptData: AgentAttemptBinding = {
          kind: 'agent-attempt',
          attemptId,
          workspaceId: input.workspaceId,
          ...(contextDigest !== undefined ? { contextDigest } : {}),
          ...(input.launch !== undefined
            ? {
                launch: {
                  session: input.launch.session.kind,
                  ...(input.launch.effort !== undefined ? { effort: input.launch.effort } : {}),
                },
              }
            : {}),
          configuration: applied.configuration,
        };
        if (fresh) {
          // The last thing before the attempt is recorded, once the store would admit that write.
          await dependencies.admission(undefined).admitWrite({ specId: subject.specId });
          await dependencies.journal.publish({
            version: AGENT_ATTEMPT_JOURNAL_VERSION,
            operationId: attemptId,
            subject,
            step: step.id,
            attempt: before.attempt,
            actor: input.actor,
            workspaceId: input.workspaceId,
            turns: [turnOf(dependencies, input, contextDigest)],
            ...(restored ? { inherited: restored.inherited } : {}),
          });
        }

        return { attemptData, ...(applied.profile ? { profile: applied.profile } : {}) };
      },
    });

    // `expected` refuses a terminal run before the start, so this start activated or resumed one.
    if (started.kind === 'terminal' || !agent) {
      throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'An agent start reached no attempt.');
    }

    const binding = await bindTurn(dependencies, input, agent.taskContext?.digest);
    if (restored) {
      await settleRestore(restored.pending);
    }

    if (started.kind === 'resumed' && applied) {
      await recordTurnConfiguration(
        dependencies,
        { subject, invocationId: input.turn.invocationId },
        applied,
      );
    }

    // The commits of the agent attempts its prior work names, from their local journals.
    const context = await withAttemptCommits(
      dependencies.context,
      started.context,
      PRIOR_WORK_BRIEF_LIMITS,
    );
    // The agent notes in the attempt's scope, read once it is active, as `workflow brief` reads
    // them. They are no part of the Task context digest, so a note change refuses no retry.
    const notes = await stepNotesInSection(workflow, subject);
    // The secured work this attempt started with (ADR 0037), on every Turn of it: its brief names
    // the files, the tier and that nobody verified them.
    const inherited =
      restored?.inherited ?? (await dependencies.journal.read(binding.attemptId))?.inherited;
    const restoredWork = inherited ? await restoredWorkOf(dependencies, inherited) : undefined;

    return {
      kind: started.kind,
      subject,
      context: {
        ...context,
        agent,
        ...(notes ? { notes } : {}),
        ...(restoredWork ? { restoredWork } : {}),
      },
      binding,
    };
  });
}

/**
 * The id of the attempt a start makes: a new one, or the one of the journal an interrupted start of
 * the same request left without an attempt in the run, so no second journal names its Turn.
 */
async function attemptIdOf(
  dependencies: AgentAttemptDependencies,
  { subject, turn }: StartAgentAttemptInput,
): Promise<string> {
  const { journals } = await dependencies.journal.listActive();
  const left = journals.find(
    (journal) =>
      isDeepStrictEqual(journal.subject, subject) &&
      journal.turns.length === 1 &&
      journal.turns[0]?.invocationId === turn.invocationId,
  );
  if (!left) {
    return dependencies.newId();
  }

  const { specification, runs } = await dependencies.workflow.store.read(subject.specId);
  const recorded = [specification?.value.run, ...runs.map(({ value }) => value.run)].some((run) =>
    run?.attempts.some((record) => agentAttemptBindingOf(record)?.attemptId === left.operationId),
  );

  return recorded ? dependencies.newId() : left.operationId;
}

/** The binding of the Turn `input` starts, made now. */
function turnOf(
  dependencies: AgentAttemptDependencies,
  input: StartAgentAttemptInput,
  contextDigest: string | undefined,
): AgentTurnBinding {
  const { ownerMessages: _carried, ...bound } = input.turn;

  return {
    ...bound,
    boundAt: isoNow(dependencies.workflow),
    ...(contextDigest !== undefined ? { contextDigest } : {}),
  };
}

/** The Turn a start is judged for, before it is made. */
export type AgentStartPosition = Pick<
  StartAgentAttemptInput,
  'subject' | 'workspaceId' | 'expected'
>;

/**
 * The secured work the owner asked to restore at this start (ADR 0037): `restoring` while the start
 * brings it back, absent when an attempt of `run` recorded it already. Only a new attempt restores,
 * never Continue or Hand to agent. Read-only.
 */
async function restoreAtStart(
  dependencies: AgentAttemptDependencies,
  { subject, workspaceId, expected }: AgentStartPosition,
  run: Pick<WorkflowRun, 'attempts'>,
): Promise<{ readonly pending?: PendingRestore; readonly restoring?: PendingRestore }> {
  const pending =
    expected.attempt === undefined && expected.handOver !== true
      ? await pendingRestoreOf(dependencies, workspaceId, subject, expected.step)
      : undefined;
  if (!pending) {
    return {};
  }

  return (await inheritedBy(dependencies, run, pending.sha))
    ? { pending }
    : { pending, restoring: pending };
}

/**
 * The secured work a start at `start.expected` would bring back, for what is judged before it
 * ({@link agentStartProfileProblem}). Read-only.
 */
export async function restoreBeforeStart(
  dependencies: AgentAttemptDependencies,
  start: AgentStartPosition,
): Promise<PendingRestore | undefined> {
  const { subject } = start;
  const { specification, runs } = await dependencies.workflow.store.read(subject.specId);
  const run =
    subject.kind === 'task'
      ? runs.find(({ value }) => value.taskId === subject.taskId)?.value.run
      : specification?.value.run;

  return (await restoreAtStart(dependencies, start, run ?? { attempts: [] })).restoring;
}

/**
 * Why a Turn at `start.expected` could not use the profile of `archetype`, judged on the files the
 * start would give the agent: the secured work it restores included. Read-only.
 */
export async function agentStartProfileProblem(
  dependencies: AgentAttemptDependencies,
  start: AgentStartPosition & { readonly archetype: string },
): Promise<string | undefined> {
  const { workflow, context } = dependencies;
  const restoring = await restoreBeforeStart(dependencies, start);

  return agentProfileProblem(
    workflow.catalogue,
    restoring ? withRestoredFiles(context, restoring) : context,
    start.subject.specId,
    start.archetype,
  );
}

/**
 * Whether an attempt of the run inherited the snapshot `sha` already: its start restored it and a
 * crash came before the ref was deleted.
 */
async function inheritedBy(
  dependencies: AgentAttemptDependencies,
  run: Pick<WorkflowRun, 'attempts'>,
  sha: string,
): Promise<boolean> {
  for (const record of run.attempts) {
    const attemptId = agentAttemptBindingOf(record)?.attemptId;
    if (
      attemptId !== undefined &&
      (await dependencies.journal.read(attemptId))?.inherited?.snapshot === sha
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Record the Turn in the active attempt's journal (inside the start's section). A new attempt's is
 * there already ({@link startAgentAttempt}).
 */
async function bindTurn(
  dependencies: AgentAttemptDependencies,
  input: StartAgentAttemptInput,
  contextDigest: string | undefined,
): Promise<AgentAttemptBinding> {
  const { workflow } = dependencies;
  // A resume writes nothing in the store, so the journal write is admitted on its own.
  await dependencies.admission(undefined).admitWrite({ specId: input.subject.specId });
  const snapshot = await workflow.store.read(input.subject.specId);
  const run = loadSubject(workflow.catalogue, snapshot, input.subject).run;
  const active = activeAttempt(run);
  const binding = agentAttemptBindingOf(active);
  if (!active || run.position.state !== 'active') {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', 'An agent start left no active attempt.');
  }

  if (!binding) {
    throw new WorkflowError(
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      `The active attempt of "${active.step}" was not started with Run with agent; it cannot get a new Turn.`,
    );
  }

  if (binding.workspaceId !== input.workspaceId) {
    throw new WorkflowError(
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      `The attempt ${active.step}#${String(active.attempt)} works in another checkout.`,
    );
  }

  const carried = input.turn.ownerMessages ?? [];
  const turn = turnOf(dependencies, input, contextDigest);
  const journal = await dependencies.journal.read(binding.attemptId);
  if (!journal) {
    // Removed, or written in another clone: nothing here says whether its agent ever ran.
    throw new WorkflowError(
      'WORKFLOW_POSITION_INVALID',
      `This Project has no record of how the agent of ${active.step}#${String(active.attempt)} was started, so it cannot continue it; take the step over instead.`,
    );
  }

  const known = journal.turns.find((entry) => entry.invocationId === turn.invocationId);
  if (known) {
    // A retry of this Turn's start is the same binding; an earlier Turn is never bound again.
    if (known !== journal.turns.at(-1) || known.turnId !== turn.turnId) {
      throw new WorkflowError(
        'WORKFLOW_ATTEMPT_MISMATCH',
        'This invocation was bound to another Turn of the attempt already.',
      );
    }

    if (known.requestDigest !== turn.requestDigest) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CONFLICT',
        'This request id was used for another request, which is still being resolved; read the ' +
          'attempt again before asking with a new request.',
      );
    }

    assertBriefedContext(known, contextDigest);

    return binding;
  }

  if (journal.turns.length >= AGENT_ATTEMPT_TURNS_MAX) {
    invalidInput(`An agent attempt takes at most ${String(AGENT_ATTEMPT_TURNS_MAX)} Turns.`);
  }

  // A new Turn: a refusal to continue no longer holds.
  const { continueRefusal: _held, ...open } = journal;
  const next: AgentAttemptJournal = {
    ...open,
    turns: [...journal.turns, turn],
    ...carriedDelivered(journal, carried, turn),
  };
  await dependencies.journal.publish(next);

  return binding;
}

/**
 * The owner messages a new Turn's request carries, recorded `delivered` in it in the same publication
 * as its binding (a later Turn finds none of them pending). Only pending messages may be carried.
 */
function carriedDelivered(
  journal: AgentAttemptJournal,
  carried: readonly string[],
  turn: AgentTurnBinding,
): Pick<AgentAttemptJournal, 'ownerMessages'> {
  if (carried.length === 0) {
    return {};
  }

  const pending = new Set(pendingAgentOwnerMessages(journal).map((entry) => entry.messageId));
  if (carried.some((id) => !pending.has(id))) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CONFLICT',
      'An owner message this Turn would carry was given to the agent already.',
    );
  }

  return {
    ownerMessages: (journal.ownerMessages ?? []).map((entry) =>
      carried.includes(entry.messageId)
        ? {
            ...entry,
            state: 'delivered' as const,
            invocationId: turn.invocationId,
            deliveredAt: turn.boundAt,
          }
        : entry,
    ),
  };
}

/**
 * A Turn is briefed with exactly the context it was bound with: the Task context digest recorded on
 * the Turn. A context that changed since (a document or a legacy pre-#414 digest) is refused;
 * Continue binds a new Turn briefed with the current context, preserving the attempt and Session.
 */
function assertBriefedContext(turn: AgentTurnBinding, contextDigest: string | undefined): void {
  if (turn.contextDigest !== contextDigest) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CONFLICT',
      'The Task context changed after this Turn was bound, so the agent would not be briefed with ' +
        'what the attempt records; continue the attempt to brief it with the current context.',
    );
  }
}

/** The Turn `invocationId` of the agent attempt `attemptId`, to brief it again. */
export interface AgentTurnContextInput {
  readonly subject: WorkflowSubject;
  readonly attemptId: string;
  readonly invocationId: string;
}

/**
 * The step context to brief a bound Turn with when its dispatch is completed later (a retry after a
 * failure between the start and the dispatch): read now, and refused (`WORKFLOW_STATE_CONFLICT`)
 * unless its Task context digest is the one the Turn was bound with, or when its attempt is not the
 * active one any more (`WORKFLOW_ATTEMPT_MISMATCH`). Records what the Turn is started with now
 * (`applied` by the Runtime) when that is not what the attempt records.
 */
export async function resumeAgentTurnContext(
  dependencies: AgentAttemptDependencies,
  input: AgentTurnContextInput & { readonly applied?: AppliedTurnSettings },
): Promise<StepContext & { readonly agent: AgentStepContext }> {
  const { workflow, context: source } = dependencies;
  const { subject } = input;

  return workflow.serialize(async () => {
    const { context } = await turnContextInSection(dependencies, input);
    const { profile, taskContext } = context.agent;
    const step = await workStepOf(dependencies, input);
    assertBriefedContext(context.turn, taskContext?.digest);
    await recordTurnConfiguration(
      dependencies,
      input,
      await configurationOf(workflow.catalogue, source, subject, step, profile, input.applied),
    );

    return context.value;
  });
}

/**
 * The step context of a bound Turn read now, for `workflow brief` (the agent's read of its current
 * brief): like {@link resumeAgentTurnContext}, but a Task context that changed since the Turn was bound
 * is reported (`contextChanged`) instead of refused, so the agent reads the current one. Read-only.
 */
export async function readCurrentAgentTurnContext(
  dependencies: AgentAttemptDependencies,
  input: AgentTurnContextInput,
): Promise<{
  readonly context: StepContext & { readonly agent: AgentStepContext };
  readonly contextChanged: boolean;
}> {
  const { context, contextChanged } = await dependencies.workflow.serialize(() =>
    turnContextInSection(dependencies, input),
  );

  return { context: context.value, contextChanged };
}

async function turnContextInSection(
  dependencies: AgentAttemptDependencies,
  input: AgentTurnContextInput,
) {
  const { workflow } = dependencies;
  const journal = await dependencies.journal.read(input.attemptId);
  const turn = journal?.turns.find((entry) => entry.invocationId === input.invocationId);
  if (!journal || !turn || journal.subject.specId !== input.subject.specId) {
    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      'This Turn is not bound to the agent attempt.',
    );
  }

  const context = await stepContextInSection(
    workflow,
    dependencies.context,
    input.subject,
    PRIOR_WORK_BRIEF_LIMITS,
  );
  const agent = context.agent!;
  const restoredWork = journal.inherited
    ? await restoredWorkOf(dependencies, journal.inherited)
    : undefined;

  return {
    context: {
      turn,
      agent,
      value: { ...context, agent, ...(restoredWork ? { restoredWork } : {}) },
    },
    contextChanged: turn.contextDigest !== agent.taskContext?.digest,
  };
}
