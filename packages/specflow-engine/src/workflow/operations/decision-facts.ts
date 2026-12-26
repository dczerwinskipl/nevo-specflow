import type { AgentNoteEntry, DecisionCarrier } from '@nevo/specflow-contracts/documents';
import { findStep } from '@nevo/workflow';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { WorkflowDefinition, WorkflowStep } from '../definitions/model';
import { WorkflowError } from '../errors';
import { completionNotesOf, type CompletionNotes } from '../state/completion-notes';
import type { WorkflowRun } from '../state/model';
import { noteTasksOf } from '../state/note-fold';
import type { ExecutionSnapshot, WorkflowStore } from '../state/store';
import { pinnedDefinitionIfUnchanged } from '../state/pinned-definition';
import {
  decisionCarrierOf,
  withCarrier,
  type CarrierContext,
  type DecisionAutomation,
} from './decision-carrier';

/**
 * The decision-request facts of a Specification (#328 S2), derived from its pinned workflow and
 * where its run stands, so a client, the CLI and a later orchestrator read them and never analyse the
 * workflow graph themselves:
 *
 * - `returns`: the checkpoints a decision may return the Specification to, and an agent may
 *   recommend: the workflow's declared returns that the run reached (exactly the rule of a return);
 * - the workflow's part of `carrier`: who carries out a decision decided in place: the Specification step an agent may do
 *   that the run is at, or reaches next through a wait step's `tasks-finished` without a step only a
 *   person does on the way; `none` otherwise, also while the step the run is at is held where no
 *   agent works on it (`held`: its result awaits confirmation, or a person works on it);
 * - `carrier`, `requests`: who carries a decision out, automation and the owner included
 *   (`decision-carrier.ts`).
 *
 * No step names are known here: only the declared returns, executors and wait transitions.
 */

/** A checkpoint a decision may return to. */
export interface DecisionReturn {
  readonly step: string;
  readonly title: string;
  readonly label?: string;
}

/** Who carries out a decision decided in place. */
export type DecisionExecutor =
  | {
      readonly kind: 'step';
      readonly step: string;
      readonly title: string;
      /** An agent's attempt of that step is open: it is the one that carries the decision out. */
      readonly active?: true;
    }
  | {
      readonly kind: 'none';
      /** The step the run is at, where no agent works on it now. */
      readonly held?: {
        readonly reason: 'awaiting-confirmation' | 'person-working';
        readonly step: string;
        readonly title: string;
      };
    };

/** What the pinned workflow alone says. */
export interface WorkflowDecisionFacts {
  readonly returns: readonly DecisionReturn[];
  readonly executor: DecisionExecutor;
}

export interface DecisionFacts extends Pick<WorkflowDecisionFacts, 'returns'> {
  /** Who would carry out a decision in place made now. */
  readonly carrier: DecisionCarrier;
  /** The decided requests that are not carried out yet, oldest first. */
  readonly requests: readonly {
    readonly noteId: string;
    readonly title: string;
    readonly decisionId: string;
    readonly carrier: DecisionCarrier;
  }[];
}

/** What the reads of decision requests need of the workflow. */
export interface DecisionReader {
  readonly store: Pick<WorkflowStore, 'readNotes'>;
  readonly catalogue: ExecutionCatalogue;
  /**
   * What automation does with the decisions of a Specification. Asked inside `serialize`, so it takes
   * no lock of the project. Absent: nothing is known about automation (the CLI).
   */
  readonly decisionAutomation?: (specId: string) => Promise<DecisionAutomation>;
}

/** The declared returns of `definition` whose step the run reached, in declared order. */
export function reachedReturns(definition: WorkflowDefinition, run: WorkflowRun) {
  return definition.returns.filter((entry) =>
    run.attempts.some((record) => record.step === entry.step),
  );
}

function titleOf(definition: WorkflowDefinition, step: string): string {
  return findStep(definition, step)?.title ?? step;
}

/** The checkpoints a decision on `run` may return to. */
export function decisionReturnsOf(
  definition: WorkflowDefinition,
  run: WorkflowRun,
): DecisionReturn[] {
  return reachedReturns(definition, run).map((entry) => ({
    step: entry.step,
    title: titleOf(definition, entry.step),
    ...(entry.label !== undefined ? { label: entry.label } : {}),
  }));
}

/**
 * Who carries out a decision decided in place on `run`, by a path an agent really takes now. A step
 * the run holds where no agent works names none (`held`): a result awaiting the owner's confirmation
 * (its agent finished; the step's result is what the owner confirms or rejects), or an active attempt
 * a person works on, whatever executors the step allows. Otherwise, from the step the run is at
 * (ready, or active with an agent's attempt), a work step an agent may do carries it out; a work step
 * only a person does stops the walk (`none`); a wait step continues with its
 * `tasks-finished` target (the run ending there: `none`). A run that ended has none.
 */
export function decisionExecutorOf(
  definition: WorkflowDefinition,
  run: WorkflowRun,
): DecisionExecutor {
  const position = run.position;
  if (position.state === 'terminal' || position.state === 'not-started') {
    return { kind: 'none' };
  }

  const held = heldReasonOf(run);
  if (held !== undefined) {
    return {
      kind: 'none',
      held: { reason: held, step: position.step, title: titleOf(definition, position.step) },
    };
  }

  const seen = new Set<string>();
  let stepId: string | undefined = position.step;
  while (stepId !== undefined && !seen.has(stepId)) {
    seen.add(stepId);
    const step: WorkflowStep | undefined = findStep(definition, stepId);
    if (step === undefined) {
      return { kind: 'none' };
    }

    if (step.kind === 'work') {
      return step.executors.includes('agent')
        ? {
            kind: 'step',
            step: step.id,
            title: step.title,
            ...(position.state === 'active' && position.step === step.id
              ? { active: true as const }
              : {}),
          }
        : { kind: 'none' };
    }

    const finished: WorkflowStep['transitions'][number] | undefined = step.transitions.find(
      (transition: WorkflowStep['transitions'][number]) => transition.on === 'tasks-finished',
    );
    stepId = finished?.target.kind === 'step' ? finished.target.step : undefined;
  }

  return { kind: 'none' };
}

/** Why no agent works on the step the run is at now, when it is held. */
function heldReasonOf(run: WorkflowRun): 'awaiting-confirmation' | 'person-working' | undefined {
  const position = run.position;
  if (position.state === 'awaiting-confirmation') {
    return 'awaiting-confirmation';
  }

  if (position.state !== 'active') {
    return undefined;
  }

  const attempt = run.attempts.find(
    (record) => record.step === position.step && record.attempt === position.attempt,
  );

  return attempt?.actor !== undefined && attempt.actor.class !== 'agent'
    ? 'person-working'
    : undefined;
}

/**
 * The decision facts of `snapshot`'s Specification, while its run has not ended and its pinned
 * workflow is unchanged; `undefined` otherwise (no run, ended, or a changed definition).
 */
export function decisionFactsOf(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot,
): WorkflowDecisionFacts | undefined {
  const run = snapshot.specification?.value.run;
  if (run === undefined || run.position.state === 'terminal') {
    return undefined;
  }

  const definition = pinnedDefinitionIfUnchanged(catalogue, run);

  return definition === undefined
    ? undefined
    : {
        returns: decisionReturnsOf(definition, run),
        executor: decisionExecutorOf(definition, run),
      };
}

/**
 * The title of a checkpoint a decision request names (an agent's recommendation): a declared return
 * of the Specification's pinned workflow its run reached. Refused `WORKFLOW_RETURN_NOT_ALLOWED`
 * otherwise, also without a run or with a changed definition.
 */
export function assertDecisionReturn(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot,
  step: string,
): string {
  const facts = decisionFactsOf(catalogue, snapshot);
  const found = facts?.returns.find((entry) => entry.step === step);
  if (found === undefined) {
    throw new WorkflowError(
      'WORKFLOW_RETURN_NOT_ALLOWED',
      facts === undefined
        ? `No checkpoint can be recommended now: the Specification's workflow has not started, has ended, or its pinned definition changed.`
        : `"${step.slice(0, 80)}" is not a checkpoint the Specification can return to${
            facts.returns.length > 0
              ? `; it can return to: ${facts.returns.map((entry) => entry.step).join(', ')}`
              : ': it has reached no declared return yet'
          }.`,
    );
  }

  return found.title;
}

/**
 * The notes of `snapshot`'s Specification for its attention, folded with its Tasks, and the note files
 * that do not read back, each open decision request with who carries it out; `undefined` once its run
 * ended. Read in the caller's `serialize` section, like the snapshot.
 */
export async function specificationCompletionNotes(
  reader: DecisionReader,
  snapshot: ExecutionSnapshot,
): Promise<CompletionNotes | undefined> {
  if (snapshot.specification?.value.run.position.state === 'terminal') {
    return undefined;
  }

  const notes = completionNotesOf(
    await reader.store.readNotes(snapshot.specId),
    noteTasksOf(snapshot),
  );
  if (!notes.entries.some((entry) => entry.state.decision?.phase !== undefined)) {
    return notes;
  }

  const context = await carrierContextOf(reader, snapshot);

  return { ...notes, entries: notes.entries.map((entry) => withCarrier(entry, context)) };
}

/** What decides who carries a decision of `snapshot`'s Specification out. */
export async function carrierContextOf(
  { catalogue, decisionAutomation }: Pick<DecisionReader, 'catalogue' | 'decisionAutomation'>,
  snapshot: ExecutionSnapshot | undefined,
): Promise<CarrierContext> {
  const executor = snapshot && decisionFactsOf(catalogue, snapshot)?.executor;
  if (executor === undefined) {
    return {};
  }

  const automation = await decisionAutomation?.(snapshot!.specId);

  return { executor, ...(automation !== undefined ? { automation } : {}) };
}

/** The facts as the action projection carries them. */
export async function presentedDecisionFacts(
  reader: DecisionReader,
  snapshot: ExecutionSnapshot,
  entries: readonly AgentNoteEntry[],
): Promise<DecisionFacts | undefined> {
  const facts = decisionFactsOf(reader.catalogue, snapshot);
  const carrier = facts && decisionCarrierOf(await carrierContextOf(reader, snapshot));

  return (
    carrier && {
      returns: facts.returns,
      carrier,
      requests: entries.flatMap(({ note, state }) =>
        state.decision?.phase === 'awaiting-execution' &&
        state.decision.current !== undefined &&
        state.decision.carrier !== undefined
          ? [
              {
                noteId: note.id,
                title: note.title,
                decisionId: state.decision.current.eventId,
                carrier: state.decision.carrier,
              },
            ]
          : [],
      ),
    }
  );
}
