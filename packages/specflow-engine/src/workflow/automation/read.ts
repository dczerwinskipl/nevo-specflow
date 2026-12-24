import { deriveReading, type ExecutionReading } from '../operations/execution-read';
import { withNotesReadOnce, type ActionDependencies } from '../operations/actions';
import { specificationCompletionNotes } from '../operations/decision-facts';
import { forOneRead } from '../operations/task-references';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { CompletionNotes } from '../state/completion-notes';
import type { FindingDecision } from '../state/finding-decision';
import { agentAttemptBindingOf, type WorkflowRun, type WorkflowSubject } from '../state/model';
import type { SpecificationAttemptCommitWait } from '../../specs/uncommitted/attempts';

/** What automation decides from: one snapshot of the Specification's execution. */
export interface AutomationReading extends ExecutionReading {
  readonly catalogue: ExecutionCatalogue;
  /** Absent once the Specification ended. */
  readonly notes?: CompletionNotes;
  readonly findingDecisions: readonly FindingDecision[];
  /** A finished agent attempt of the Specification whose commit waits or failed. */
  readonly attemptCommit?: SpecificationAttemptCommitWait;
  /** The suspensions held for the owner in the Specification's checkout. */
  readonly heldSuspensions: readonly SpecificationAttemptCommitWait[];
}

export function readAutomation(
  outer: ActionDependencies,
  specId: string,
): Promise<AutomationReading> {
  return outer.serialize(async () => {
    const dependencies = withNotesReadOnce(forOneRead(outer));
    const snapshot = await dependencies.store.read(specId);
    const reading = await deriveReading(dependencies, snapshot, { tasks: 'all' });
    const notes = await specificationCompletionNotes(dependencies.store, snapshot);
    const attemptCommit = await outer.holds?.attemptCommit?.(specId);
    const held = (await outer.holds?.heldSuspensions?.(specId)) ?? [];

    return {
      ...reading,
      catalogue: dependencies.catalogue,
      ...(notes ? { notes } : {}),
      findingDecisions: snapshot.findingDecisions ?? [],
      ...(attemptCommit ? { attemptCommit } : {}),
      heldSuspensions: held.map((hold) => hold.wait),
    };
  });
}

/** An attempt an agent has open. */
export interface OpenAgentAttempt {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly attempt: number;
  readonly sequence: number;
  /** Absent for an attempt the Runtime did not start: nothing is known about its agent. */
  readonly attemptId?: string;
}

/** Every open agent attempt of the Specification: its own first, then its Tasks'. */
export function openAgentAttemptsOf(
  reading: Pick<ExecutionReading, 'inspection'>,
): OpenAgentAttempt[] {
  return subjectRuns(reading).flatMap(({ subject, run }): OpenAgentAttempt[] => {
    const { position } = run;
    const record =
      position.state === 'active'
        ? run.attempts.find(
            (entry) => entry.step === position.step && entry.attempt === position.attempt,
          )
        : undefined;
    if (record?.actor?.class !== 'agent') {
      return [];
    }

    const attemptId = agentAttemptBindingOf(record)?.attemptId;

    return [
      {
        subject,
        step: record.step,
        attempt: record.attempt,
        sequence: record.sequence,
        ...(attemptId !== undefined ? { attemptId } : {}),
      },
    ];
  });
}

function subjectRuns({ inspection }: Pick<ExecutionReading, 'inspection'>): {
  readonly subject: WorkflowSubject;
  readonly run: WorkflowRun;
}[] {
  const { specId, specification } = inspection;

  return [
    ...(specification
      ? [{ subject: { kind: 'specification' as const, specId }, run: specification.record.run }]
      : []),
    ...inspection.tasks.flatMap(({ record }) =>
      record.run
        ? [{ subject: { kind: 'task' as const, specId, taskId: record.taskId }, run: record.run }]
        : [],
    ),
  ];
}

/** The run of a subject; `undefined` before its first start. */
export function runOf(
  reading: Pick<ExecutionReading, 'inspection'>,
  subject: WorkflowSubject,
): WorkflowRun | undefined {
  return subjectRuns(reading).find(
    (entry) =>
      entry.subject.kind === subject.kind &&
      (entry.subject.kind !== 'task' ||
        (subject.kind === 'task' && entry.subject.taskId === subject.taskId)),
  )?.run;
}

/** The sequence of the newest history entry of a run; 0 before its first start. */
export const newestSequence = (run: WorkflowRun | undefined): number =>
  Math.max(
    0,
    ...(run?.attempts ?? []).map((entry) => entry.sequence),
    ...(run?.returns ?? []).map((entry) => entry.sequence),
  );

/** The sequence of the last return of the Specification to an earlier step; 0 when there is none. */
export function specificationReturnOf({
  inspection,
}: Pick<ExecutionReading, 'inspection'>): number {
  const run = inspection.specification?.record.run;

  return Math.max(
    0,
    ...(run?.returns ?? []).map((entry) => entry.sequence),
    ...(run?.attempts ?? [])
      .filter((entry) => entry.outcome?.kind === 'returned')
      .map((entry) => entry.sequence),
  );
}
