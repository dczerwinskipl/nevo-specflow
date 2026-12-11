import { createContext, useContext, type ReactNode } from 'react';

/*
 * MOCK (#361, task scope readiness). Disposable design mock for owner acceptance, never merged as
 * is. The production components read this context only inside a story that provides it; without a
 * provider every component renders exactly as on main.
 */

/** The id of the mocked breakdown exit gate ("Every new task has a prepared scope"). */
export const MOCK_SCOPE_GATE_ID = 'mock-drafts-task-scope';

export interface MockTask {
  readonly taskId: string;
  readonly title: string;
}

export interface TaskScopeMockState {
  /** New task: the optional Task scope field, always shown (A) or behind "Add task scope" (B). */
  readonly newTask?: {
    readonly variant: 'field' | 'disclosure';
    /** The form as the person left it (a filled scope). */
    readonly prefill?: {
      readonly taskId: string;
      readonly title: string;
      readonly summary: string;
      readonly scope: string;
    };
    /** Variant B opened ("Add task scope" pressed). */
    readonly opened?: boolean;
  };
  /** The Task scope row of the Task screen. */
  readonly scopeRow?: {
    /** "Use as scope" as a link on the label line (A) or a small secondary button (B). */
    readonly variant: 'inline' | 'button';
    readonly state:
      | 'baseline'
      | 'pending'
      | 'accepted'
      | 'refused-busy'
      | 'held-by-agent'
      | 'archived'
      | 'editing';
    /** The step whose exit gate needs this Task's scope ("Break the solution down"). */
    readonly neededToFinish?: string;
    /** The step of the agent's attempt whose uncommitted work holds task.md. */
    readonly heldStep?: string;
  };
  /** The breakdown exit gate unmet: the Tasks that still hold only their initial content. */
  readonly gate?: {
    /** Links under the gate line (A) or a mark on each Task row (B). */
    readonly variant: 'links' | 'rows';
    readonly failing: readonly MockTask[];
    readonly onOpenTask?: (taskId: string) => void;
  };
}

const TaskScopeMockContext = createContext<TaskScopeMockState | undefined>(undefined);

export function TaskScopeMockProvider({
  value,
  children,
}: {
  readonly value: TaskScopeMockState;
  readonly children: ReactNode;
}) {
  return <TaskScopeMockContext.Provider value={value}>{children}</TaskScopeMockContext.Provider>;
}

/** The mock's state inside a #361 story; undefined everywhere else (production behaviour). */
export function useTaskScopeMock(): TaskScopeMockState | undefined {
  return useContext(TaskScopeMockContext);
}
