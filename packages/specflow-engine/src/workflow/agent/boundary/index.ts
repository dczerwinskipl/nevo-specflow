import { activeAttempt, WorkflowError as CoreWorkflowError } from '@nevo/workflow';

import { isStandaloneRecordPath } from '../../../specs/execution-paths';
import { WorkflowError } from '../../errors';
import { loadSubject } from '../../operations/loaded-execution';
import type { ExpectedPosition } from '../../operations/start';
import { agentAttemptBindingOf, type WorkflowSubject } from '../../state/model';
import type { AgentAttemptDependencies } from '../dependencies';
import {
  assertBaselineUnchanged,
  assertCleanBaseline,
  assertNoOwnerWork,
  ownerStateUncommitted,
  assertDeclaredPathsShape,
  assertFinishAttribution,
  detectedChangedPaths,
  type AttributionFacts,
} from './attribution';
import { assertNoGitOperation } from './git-operation';
import { assertNotInterrupted } from '../interruption/lock-out';

export {
  AttributionRefusalError,
  type AttributionArea,
  type AttributionDetails,
  type AttributionFacts,
  type DirtyPathFact,
} from './attribution';

/**
 * The changed files an agent finish proposal declares (`changes.paths`, B3 rule 4); an empty list
 * declares that the attempt changed none.
 */
export interface AgentDeclaredChanges {
  readonly paths: readonly string[];
}

/**
 * The changed files an agent finish is judged with: `declared` by the agent, or (no declaration)
 * `detected` from the checkout; `paths` sorted; `facts` the checkout as read (`undefined` with Git
 * off: nothing is detected, judged or committed, so a detected set is empty).
 */
export interface AgentFinishChanges {
  readonly source: 'declared' | 'detected';
  readonly paths: readonly string[];
  readonly facts: AttributionFacts | undefined;
}

export interface AgentTurnAdmissionInput {
  readonly subject: WorkflowSubject;
  readonly workspaceId: string;
  /**
   * The position the Turn works on: a new attempt of `step`, (Continue) `step#attempt`, or (Hand to
   * agent, `handOver`) a new attempt after the owner's `step#attempt`.
   */
  readonly expected: ExpectedPosition;
  /**
   * A new attempt's start that restores secured work (ADR 0037): the restored files with their
   * content, which its baseline may hold.
   */
  readonly inherited?: readonly { readonly path: string; readonly sha256: string | null }[];
}

/**
 * The admission of an agent Turn's dispatch. An unfinished Git operation in the checkout refuses it
 * first (`WORKFLOW_GIT_OPERATION_IN_PROGRESS`): the step could not be committed. Then the baseline (B3
 * rules 1 and 2): for a new attempt, or one
 * none of whose Turns settled yet, the checkout must be clean but for the Engine's own uncommitted
 * writes (`WORKFLOW_DIRTY_BASELINE`); for Continue, nothing outside them may have changed since the
 * dirty set recorded when the previous Turn settled (`WORKFLOW_BASELINE_CHANGED`; no record while Git
 * is on refuses). For Hand to agent, nothing may be dirty but the owner's workflow state
 * (`WORKFLOW_OWNER_WORK_UNCOMMITTED`, `assertNoOwnerWork`), then the clean baseline as for a new
 * attempt. A new attempt (a start or a hand) then refuses the owner's workflow state its start does
 * not commit (`WORKFLOW_OWNER_STATE_UNCOMMITTED`, `assertOwnerStateCommittable`), so the start form
 * explains it before action. With Git off nothing is checked. A position that is not the active attempt is left
 * to the start, which refuses it.
 *
 * Read-only and lock-free: `startAgentAttempt` runs it inside its section before anything is
 * written, and the Runtime calls it again at the dispatch, while the Turn's claim is held and before
 * the provider process exists.
 */
export async function admitAgentTurn(
  dependencies: Pick<
    AgentAttemptDependencies,
    'boundary' | 'journal' | 'workflow' | 'ownerWorkflowState' | 'ownerStartCommit'
  >,
  input: AgentTurnAdmissionInput,
): Promise<AttributionFacts | undefined> {
  await assertNoGitOperation(dependencies, input.workspaceId, 'No agent was started');
  const facts = await dependencies.boundary.facts(input.workspaceId);
  if (facts === undefined) {
    return undefined;
  }

  if (input.expected.handOver === true) {
    assertNoOwnerWork(
      facts,
      await dependencies.ownerWorkflowState(input.workspaceId, input.subject.specId),
    );
  }

  if (input.expected.attempt === undefined || input.expected.handOver === true) {
    assertCleanBaseline(facts, input.inherited);
    const ownerState = await dependencies.ownerWorkflowState(
      input.workspaceId,
      input.subject.specId,
    );
    if (ownerState.length > 0) {
      const start = await dependencies.ownerStartCommit(input.workspaceId, input.subject);
      assertOwnerStateCommittable(facts, ownerState, start.paths);
    }

    return facts;
  }

  const { workflow } = dependencies;
  let attemptId: string | undefined;
  try {
    const snapshot = await workflow.store.read(input.subject.specId);
    const run = loadSubject(workflow.catalogue, snapshot, input.subject).run;
    const position = run.position;
    attemptId =
      position.state === 'active' &&
      position.step === input.expected.step &&
      position.attempt === input.expected.attempt
        ? agentAttemptBindingOf(activeAttempt(run))?.attemptId
        : undefined;
  } catch (error) {
    // The start judges a subject or position it cannot load, with its own refusal.
    if (error instanceof CoreWorkflowError) {
      return facts;
    }

    throw error;
  }

  if (attemptId === undefined) {
    return facts;
  }

  const journal = await dependencies.journal.read(attemptId);
  assertNotInterrupted(journal);
  if (journal?.proposal?.state === 'held') {
    throw suspensionHeldRefusal();
  }

  if (!journal?.turns.some((turn) => turn.finalizedAt !== undefined)) {
    assertCleanBaseline(facts, journal?.inherited?.paths);

    return facts;
  }

  assertBaselineUnchanged(facts, journal.dirtySet);

  return facts;
}

/**
 * A Continue of an attempt whose suspension waits for the owner (#328 S3a): the owner decides first.
 */
export function suspensionHeldRefusal(): WorkflowError {
  return new WorkflowError(
    'WORKFLOW_SUSPENSION_HELD',
    'The agent proposed to suspend this step with uncommitted work, and that waits for your decision: confirm the suspension (its work is committed as work in progress), or reject it, which lets the agent continue.',
  );
}

/**
 * Before the start's commit: the owner's workflow state (`pending`) the start's own commit does not
 * take (`committed`: the owner's operations on the subject's run record and what travels with them,
 * `ownerStartCommit`) refuses the new attempt, as {@link assertOwnerStateCommitted} would after the
 * commit, so the start form explains it before action and nothing is committed for a refused start.
 */
export function assertOwnerStateCommittable(
  facts: AttributionFacts,
  pending: readonly string[],
  committed: readonly string[],
): void {
  const taken = new Set(committed);
  assertOwnerStateCommitted(
    facts,
    pending.filter((path) => !taken.has(path)),
  );
}

/**
 * A new agent attempt starts from a checkout where SpecFlow's own workflow state of the
 * Specification is committed (D15): the start commits the owner's own workflow state of the subject
 * first (`afterOwnerChange`, #259); what is still uncommitted and dirty then (`pending`: another
 * operation's change, or one the owner's commit held or failed to commit) would be written into by
 * the agent's start and finish, and its attempt commit would refuse it as mixed. Refused
 * `WORKFLOW_OWNER_STATE_UNCOMMITTED`, naming it.
 *
 * Agent notes (`.execution/notes/**`, ADR 0031) never refuse: a note is a create-only record no later
 * write touches, so nothing can be mixed into it, and a note an ended attempt left (Return, Take
 * over) must not block the retry. The owner's commits take such notes when they can
 * (`orphanNoteOperationsOf`); one they cannot take stays uncommitted for Repository or Close. They
 * stay in the owner's workflow state (`ownerWorkflowState`), which Hand to agent allows
 * (`assertNoOwnerWork`). The same holds for an owner's decision about a finding (ADR 0040), committed
 * when it is made: one whose commit failed goes with the next owner's commit, this start's included
 * (`leftDecisionOperationsOf`), and never blocks another Task's attempt.
 */
export function assertOwnerStateCommitted(
  facts: AttributionFacts | undefined,
  owned: readonly string[],
): void {
  const pending = owned.filter((path) => !isStandaloneRecordPath(path));
  if (facts === undefined || pending.length === 0) {
    return;
  }

  const dirty = new Set(facts.paths.map((fact) => fact.path));
  const uncommitted = facts.incomplete ? [...pending] : pending.filter((path) => dirty.has(path));
  if (uncommitted.length > 0) {
    throw ownerStateUncommitted(uncommitted);
  }
}

/**
 * The attribution checks of an agent finish (B6, B3 rules 3 and 4) on the attempt's checkout now:
 * at submission (`proposeAgentFinish`) and again at the finalize re-validation. The declared paths'
 * shape is checked first and always; with Git off nothing else is. Returns the facts it judged
 * (`undefined` with Git off): the finalize records the declared paths' hashes from them.
 */
export async function assertAgentFinishAttribution(
  dependencies: Pick<AgentAttemptDependencies, 'boundary'>,
  workspaceId: string,
  changes: AgentDeclaredChanges | undefined,
): Promise<AttributionFacts | undefined> {
  const declared = changes?.paths ?? [];
  assertDeclaredPathsShape(declared);
  const facts = await dependencies.boundary.facts(workspaceId);
  if (facts !== undefined) {
    assertFinishAttribution(facts, declared);
  }

  return facts;
}

/**
 * The changed files of an agent finish proposal, read once from the checkout: the declared paths
 * (their shape checked first), or with none declared the detected set (`detectedChangedPaths`). Judge
 * them with {@link judgeAgentFinishChanges}.
 */
export async function resolveAgentFinishChanges(
  dependencies: Pick<AgentAttemptDependencies, 'boundary'>,
  workspaceId: string,
  declared: readonly string[] | undefined,
): Promise<AgentFinishChanges> {
  if (declared !== undefined) {
    assertDeclaredPathsShape(declared);
  }

  const facts = await dependencies.boundary.facts(workspaceId);
  if (declared !== undefined) {
    return { source: 'declared', paths: [...declared].sort(), facts };
  }

  return {
    source: 'detected',
    paths: facts === undefined ? [] : detectedChangedPaths(facts),
    facts,
  };
}

/** The attribution checks of an agent finish on the changes resolved for it (nothing with Git off). */
export function judgeAgentFinishChanges(changes: AgentFinishChanges): void {
  if (changes.facts !== undefined) {
    assertFinishAttribution(changes.facts, changes.paths);
  }
}
