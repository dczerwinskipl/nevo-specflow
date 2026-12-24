import type { AutomationTaskOption } from '@nevo/specflow-contracts/automation';
import {
  automationRunOf,
  decideAutomation,
  openAgentAttemptsOf,
  readAutomationForRead,
  returnsToOwner,
  specificationReturnOf,
  type AutomationDecision,
  type AutomationInput,
  type AutomationReading,
  type OpenAgentAttempt,
  type WorkflowDependencies,
  type WorkflowSubject,
} from '@nevo/specflow-engine';

import { isReadable, taskBoardOf, workflowOf } from '../tasks';

/** What the loop and the routes need of one reading of a Specification's execution. */
export interface AutomationView {
  /** The Specification ended: nothing of it starts any more. */
  readonly ended: boolean;
  /** The sequence of the last return of the Specification to an earlier step; 0 without one. */
  readonly specificationReturn: number;
  /** The attempts agents have open. */
  readonly open: readonly OpenAgentAttempt[];
  /** The first attempt of the step that is newer than `after`. */
  attemptSince(start: {
    readonly subject: WorkflowSubject;
    readonly step: string;
    readonly after: number;
  }): { readonly sequence: number; readonly open?: OpenAgentAttempt } | undefined;
  /** `decideAutomation`, with the chosen Tasks in the order of the Tasks page. */
  decide(input: Omit<AutomationInput, 'reading'>): AutomationDecision;
  /** How many of these Tasks are completed. */
  completed(tasks: readonly string[]): number;
  /** Every Task, in the order of the Tasks page. */
  tasks(): AutomationTaskOption[];
}

export type AutomationViews = (specId: string) => Promise<AutomationView>;

export const engineAutomationViews =
  (openWorkflow: () => Promise<WorkflowDependencies>): AutomationViews =>
  async (specId) =>
    automationViewOf(await readAutomationForRead(await openWorkflow(), specId));

function automationViewOf(reading: AutomationReading): AutomationView {
  const { inspection, facts, catalogue } = reading;
  const open = openAgentAttemptsOf(reading);
  const position = inspection.specification?.record.run.position;
  const isCompleted = (taskId: string) => {
    const task = facts.get(taskId)?.position;

    return task?.state === 'terminal' && task.outcome === 'completed';
  };

  const rows = () => taskBoardOf({ reading, catalogue }).groups.flatMap((group) => group.tasks);

  return {
    ended: position === undefined || position.state === 'terminal',
    specificationReturn: specificationReturnOf(reading),
    open,
    attemptSince({ subject, step, after }) {
      const [sequence] = (automationRunOf(reading, subject)?.attempts ?? [])
        .filter((entry) => entry.step === step && entry.sequence > after)
        .map((entry) => entry.sequence)
        .sort((left, right) => left - right);
      if (sequence === undefined) {
        return undefined;
      }

      const active = open.find(
        (entry) => sameSubject(entry.subject, subject) && entry.sequence === sequence,
      );

      return { sequence, ...(active ? { open: active } : {}) };
    },
    decide(input) {
      const order = new Map(rows().map((row, index) => [row.id, index] as const));
      const place = (taskId: string) => order.get(taskId) ?? order.size;
      const tasks = [...input.scope.tasks].sort((left, right) => place(left) - place(right));

      return decideAutomation({ ...input, reading, scope: { ...input.scope, tasks } });
    },
    completed: (tasks) => tasks.filter(isCompleted).length,
    tasks() {
      const entries = new Map(inspection.tasks.map((entry) => [entry.record.taskId, entry]));

      return rows().map((row): AutomationTaskOption => {
        const entry = entries.get(row.id);
        if (!isReadable(row) || !entry) {
          return {
            taskId: row.id,
            ...(row.title !== undefined ? { title: row.title } : {}),
            unavailable: 'broken',
            waitsFor: [],
          };
        }

        const definition = workflowOf(catalogue, entry);
        const closed =
          row.facts.position.state === 'terminal' || entry.record.status === 'cancelled';

        return {
          taskId: row.id,
          title: row.title,
          ...(closed
            ? { unavailable: 'closed' as const }
            : entry.record.status === 'draft'
              ? { unavailable: 'draft' as const }
              : {}),
          waitsFor: entry.record.dependsOn.filter((taskId) => !isCompleted(taskId)),
          ...(definition ? { returnsToOwner: returnsToOwner(definition) } : {}),
        };
      });
    },
  };
}

const sameSubject = (left: WorkflowSubject, right: WorkflowSubject): boolean =>
  left.kind === 'task'
    ? right.kind === 'task' && left.taskId === right.taskId
    : right.kind === 'specification';
