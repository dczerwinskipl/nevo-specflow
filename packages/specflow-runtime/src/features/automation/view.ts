import type { AutomationTaskOption } from '@nevo/specflow-contracts/automation';
import {
  agentAttemptBindingOf,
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
  type UnfinishedGitOperation,
  type WorkflowDependencies,
  type WorkflowSubject,
} from '@nevo/specflow-engine';

import { isReadable, taskBoardOf, workflowOf } from '../tasks';
import type { AutomationLoopDependencies } from './dependencies';

/** What the loop and the routes need of one reading of a Specification's execution. */
export interface AutomationView {
  /** The Specification ended: nothing of it starts any more. */
  readonly ended: boolean;
  /** The sequence of the last return of the Specification to an earlier step; 0 without one. */
  readonly specificationReturn: number;
  /** The attempts agents have open. */
  readonly open: readonly OpenAgentAttempt[];
  /** The first attempt of the step that is newer than `after`, whoever started it. */
  attemptSince(start: {
    readonly subject: WorkflowSubject;
    readonly step: string;
    readonly after: number;
  }): AttemptSince | undefined;
  /** `decideAutomation`, with the chosen Tasks in the order of the Tasks page. */
  decide(input: Omit<AutomationInput, 'reading'>): AutomationDecision;
  /** How many of these Tasks are completed. */
  completed(tasks: readonly string[]): number;
  /** Every Task, in the order of the Tasks page. */
  tasks(): AutomationTaskOption[];
}

export interface AttemptSince {
  readonly sequence: number;
  /** Absent for an attempt of a person. */
  readonly attemptId?: string;
}

export type AutomationViews = (specId: string) => Promise<AutomationView>;

/**
 * A reading automation may keep something from. During a Git operation the records in the working tree
 * can be older, broken or gone. One that began or ended while they were read counts too, so it is asked
 * before and after.
 */
export async function readOutsideGitOperation(
  { views, gitOperation }: Pick<AutomationLoopDependencies, 'views' | 'gitOperation'>,
  specId: string,
): Promise<
  | { readonly kind: 'view'; readonly view: AutomationView }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'git-operation'; readonly operation: UnfinishedGitOperation }
> {
  const before = await gitOperation(specId);
  if (before) {
    return { kind: 'git-operation', operation: before };
  }

  const read = await views(specId).then(
    (view) => ({ kind: 'view' as const, view }),
    (error: unknown) => ({ kind: 'failed' as const, error }),
  );
  const after = await gitOperation(specId);

  return after ? { kind: 'git-operation', operation: after } : read;
}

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
      const [found] = (automationRunOf(reading, subject)?.attempts ?? [])
        .filter((entry) => entry.step === step && entry.sequence > after)
        .sort((left, right) => left.sequence - right.sequence);
      const attemptId = agentAttemptBindingOf(found)?.attemptId;

      return (
        found && {
          sequence: found.sequence,
          ...(attemptId !== undefined ? { attemptId } : {}),
        }
      );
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
