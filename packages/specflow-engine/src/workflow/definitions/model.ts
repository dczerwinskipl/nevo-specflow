import type {
  SessionPolicy,
  WorkflowEffect,
  WorkflowGateContent,
  WorkflowGateScope,
  WorkflowNotesGateScope,
  TransitionVerdict,
} from '@nevo/specflow-contracts/documents';

import type * as core from '@nevo/workflow';

/**
 * Resolved execution definitions: workflows, agent archetypes and task types, as the kind registry
 * builds them from `.nevo/definitions/{workflow,agent-archetype,task-type}/`. Defaults of the file
 * format are applied here, so progression code never re-derives them.
 *
 * A workflow is a compiled core definition (`../core`) carrying the SpecFlow annotations below,
 * which only the SpecFlow adapter interprets. Its wait-step triggers are the Task events
 * `tasks-finished` and `task-escalated`.
 */

export const WORKFLOW_KIND = 'workflow';
export const AGENT_ARCHETYPE_KIND = 'agent-archetype';
export const TASK_TYPE_KIND = 'task-type';

/** The Task types a Specification may create: `['*']` for any, otherwise the allowed ids. */
export type TaskTypes = readonly ['*'] | readonly string[];

export type WorkflowSubjectKind = 'specification' | 'task';

/**
 * A condition the Engine checks before a step starts (entry) or finishes (exit); `../gates`
 * evaluates it. A `document` gate (below) or a `notes` gate ({@link NotesGate}). `document`: the scope registers a document of
 * `documentType` whose file exists and has a heading for each of `requiredSections` and, with
 * `content: non-baseline`, no document of the type still holds only its initial content. A `drafts`
 * scope (an exit gate of a step that produces Tasks) asks all of it of each draft Task the step owns
 * after the finish. The core never
 * reads a gate: it is a SpecFlow annotation of the work step, so it is part of the definition's
 * revision and a run keeps the gates it was pinned with.
 */
export interface DocumentGate {
  /** Unique among the step's gates; `entry-<n>` / `exit-<n>` (from 1) when the file names none. */
  readonly id: string;
  readonly type: 'document';
  readonly label?: string;
  readonly documentType: string;
  /**
   * `subject`: the Task or Specification the run drives; `specification`: its Specification;
   * `drafts`: each draft Task the producing step owns after the finish (`ownsDraft`).
   */
  readonly scope: WorkflowGateScope;
  readonly requiredSections: readonly string[];
  /**
   * `non-baseline`: the document that satisfies the gate (one registered document of the type with
   * every required section) must also be past its initial content (content state not `baseline`).
   * Absent when the file declares none, so the gate keeps its revision.
   */
  readonly content?: WorkflowGateContent;
}

/**
 * A `notes` gate: no effectively open agent note of the Specification in `scope` (`specification`:
 * notes whose effective target is the whole Specification, a note that fell back from a removed,
 * cancelled or finished Task included; `all`: every open note), judged on every note in the state the
 * check is about (`../gates/notes.ts`).
 */
export interface NotesGate {
  readonly id: string;
  readonly type: 'notes';
  readonly label?: string;
  readonly scope: WorkflowNotesGateScope;
}

export type EntryGate = DocumentGate | NotesGate;

/** Only for the transitions of these results; absent: every transition of the step. */
export type ExitGate = EntryGate & { readonly when?: readonly string[] };

/**
 * From how many rounds of a judging step a pattern in its findings is signalled to the owner
 * (`../findings/signals`, ADR 0040). It changes nothing else about the run.
 */
export interface FindingSignalThresholds {
  /** A finding still open after this many rounds that followed an `addressed` answer. */
  readonly addressedRounds?: number;
  /** Blocking findings at one place in this many rounds. */
  readonly samePlaceRounds?: number;
  /** This many latest rounds that closed nothing while nobody answered. */
  readonly roundsWithoutProgress?: number;
  /** One step sent the work back this many times since it passed it or the owner last decided. */
  readonly returnsToOwner?: number;
}

/** What SpecFlow declares on a workflow, beyond the neutral definition. */
export interface SpecFlowAnnotations extends core.HostAnnotations {
  readonly definition: {
    readonly subject: WorkflowSubjectKind;
    /** When repeated findings are signalled; absent (or a field absent): the defaults. */
    readonly findingSignals?: FindingSignalThresholds;
    /**
     * Specification workflows only. `allow`: the run may complete with open notes nobody accounted
     * for. Absent: it waits for them, and the definition keeps the revision it had.
     */
    readonly openNotesAtCompletion?: 'allow';
  };
  readonly work: {
    /** The preferred agent archetype; named exactly when an agent may do the step. */
    readonly archetype?: string;
    readonly interaction: 'interactive' | 'autonomous';
    readonly produces?: 'tasks';
    /**
     * The step's session group: a new agent attempt prefers the newest Session of the same run in
     * which an agent of the step's archetype, or of any step of the group, worked. Absent: the
     * archetype alone decides it.
     */
    readonly sessionGroup?: string;
    /**
     * Task workflows only. `edit`: an agent attempt of the step may change its Task's scope (the
     * main document `task.md`). Absent: `task.md` is read-only for the step's agent attempts, and
     * the definition keeps the revision it had before the annotation existed.
     */
    readonly taskScope?: 'edit';
    /**
     * Absent when the step declares none, so a workflow without gates keeps the revision it had
     * before gates existed (its pinned runs stay valid).
     */
    readonly entryGates?: readonly EntryGate[];
    readonly exitGates?: readonly ExitGate[];
  };
  readonly wait: Readonly<Record<string, never>>;
  readonly transition: {
    readonly effects: readonly WorkflowEffect[];
    /** Task workflows only: the finish puts the Task on hold and escalates to the Specification. */
    readonly escalate: boolean;
    /**
     * What the result says about the work the step judged, as the file declares it. Read only through
     * `judgingResults` and `transitionVerdict`. Absent when the file declares none, so a workflow
     * without it keeps its revision.
     */
    readonly verdict?: TransitionVerdict;
    /**
     * `owner`: an agent's proposal for this transition waits for the owner's confirmation. Absent
     * when the file declares none, so a workflow without it keeps its revision.
     */
    readonly confirmation?: 'owner';
    /**
     * Escalating Task work-step transitions only: what an agent's suspension with uncommitted work
     * may do without the owner (`commit`: commit it as work in progress; `set-aside`, `discard`:
     * secure it on a private ref, ADR 0037). Absent when the file declares none (every disposition
     * then waits for the owner), so a workflow keeps its revision.
     */
    readonly work?: { readonly delegated: readonly ('commit' | 'set-aside' | 'discard')[] };
  };
  readonly return: { readonly effects: readonly WorkflowEffect[] };
}

export type WorkflowDefinition = core.WorkflowDefinition<SpecFlowAnnotations>;
export type WorkflowStep = core.WorkflowStep<SpecFlowAnnotations>;
export type WorkStep = core.WorkStep<SpecFlowAnnotations>;
export type WaitStep = core.WaitStep<SpecFlowAnnotations>;
export type WorkflowTransition = core.WorkflowTransition<SpecFlowAnnotations>;
export type WorkflowReturn = core.WorkflowReturn<SpecFlowAnnotations>;

export interface AgentArchetypeProvider {
  readonly provider: string;
  readonly model?: string;
  readonly effort?: string;
  /** Opaque provider tool rules allowed without a prompt; the Runtime interprets them. */
  readonly permissions?: { readonly allow: readonly string[] };
}

export interface AgentArchetype {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly profile?: string;
  readonly instructions?: string;
  readonly preferredProvider?: string;
  /**
   * Which Sessions a new attempt of this archetype may work in: `own` only Sessions in which only
   * this archetype's agents worked in the run, `fresh` always a new one. Absent: `any`.
   */
  readonly sessionPolicy?: Exclude<SessionPolicy, 'any'>;
  /** Set only when the role may not search the web or read its pages. */
  readonly webAccess?: false;
  readonly providers: readonly AgentArchetypeProvider[];
}

export interface TaskType {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly useWhen: string;
  readonly instructions?: string;
  readonly workflow: string;
}

export function providerOf(
  archetype: AgentArchetype,
  provider: string,
): AgentArchetypeProvider | undefined {
  return archetype.providers.find((entry) => entry.provider === provider);
}

/** The archetype's session policy, `any` when it declares none. */
export function sessionPolicyOf(archetype: AgentArchetype): SessionPolicy {
  return archetype.sessionPolicy ?? 'any';
}
