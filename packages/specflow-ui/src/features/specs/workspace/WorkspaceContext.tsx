import { createContext, useContext, type ReactNode } from 'react';
import type { NoteAction } from '../../../app/navigation/noteAction';
import type { CommitChangesTarget, FeedbackRef, NamedFindings } from '../../tasks';

/** A Full Task section an action lands on (its heading takes focus). */
export type TaskSection = 'context' | 'dependencies' | 'now';

/**
 * Where the Tasks page opens: only the Tasks blocking the Specification (`?blocking=specification`,
 * resolved by the Runtime when read), or at one group, expanded.
 */
export interface TasksPageTarget {
  readonly blocking?: 'specification';
  readonly group?: string;
}

/** Semantic operations provided by the specification workspace host. */
export interface WorkspaceRuntime {
  readonly openTask: (taskId: string, section?: TaskSection) => void;
  /** Opens the Tasks page (`/specs/:specId/tasks`); a history entry is pushed. */
  readonly openTasks: (target?: TasksPageTarget) => void;
  readonly openSession: (sessionId: string) => void;
  readonly openSessionsView: () => void;
  readonly openDoc: (docId: string, origin?: 'work' | 'documents') => void;
  readonly openDocumentsView: () => void;
  /** Opens the Specification's Notes page on the open notes (or on `noteId`), where offered. */
  readonly openNotes?: (noteId?: string, action?: NoteAction) => void;
  /** A note's address on the Notes page (a real link; activation goes through `openNotes`). */
  readonly noteHref?: (noteId: string) => string;
  readonly openRepository: () => void;
  /** Opens the Repository page on the uncommitted files, whatever it would open with. */
  readonly openUncommittedFiles: () => void;
  readonly openHistory: () => void;
  /** Opens the Specification's Workflow inspector (NOW's "Workflow", Details' workflow line). */
  readonly openWorkflow: () => void;
  /** Opens a hand-off's feedback in the shared Feedback view ("View feedback"); a Task's with `taskId`. */
  readonly openFeedback: (ref: FeedbackRef, taskId?: string) => void;
  /** Opens the standalone Review result panel from Specification Overview. */
  readonly openReviewResult?: (target: {
    readonly taskId?: string | undefined;
    readonly sessionId?: string | undefined;
    readonly stepId?: string | undefined;
    readonly attempt?: number | undefined;
    readonly result: string;
    readonly onSubjectScreen?: boolean | undefined;
  }) => void;
  /** Opens the review findings of the Specification or of a Task (`taskId`), at the `named` ones. */
  readonly openFindings: (taskId?: string, named?: NamedFindings) => void;
  /** Opens an attempt commit's Changes viewer (NOW's "View changes"); Back or Close returns. */
  readonly openCommitChanges: (target: CommitChangesTarget) => void;
  /** Opens the Specification's New Session; its entry points are gated by `startSession`. */
  readonly openNewSession: () => void;
  readonly refresh: () => void | Promise<void>;
  readonly fullTaskHref: (taskId: string) => string;
  /** The Tasks page address of a target (a real link; activation goes through `openTasks`). */
  readonly tasksHref: (target?: TasksPageTarget) => string;
  readonly canOpenSession?: boolean;
}

const WorkspaceRuntimeContext = createContext<WorkspaceRuntime | null>(null);

export interface WorkspaceProviderProps {
  readonly runtime: WorkspaceRuntime;
  readonly children: ReactNode;
}

/** Provides the WorkspaceRuntime to the workspace component tree. */
export function WorkspaceProvider({ runtime, children }: WorkspaceProviderProps) {
  return (
    <WorkspaceRuntimeContext.Provider value={runtime}>{children}</WorkspaceRuntimeContext.Provider>
  );
}

/** Hook to consume the semantic WorkspaceRuntime from any workspace section or control. */
export function useWorkspaceRuntime(): WorkspaceRuntime {
  const context = useContext(WorkspaceRuntimeContext);
  if (!context) {
    throw new Error('useWorkspaceRuntime must be used within a WorkspaceProvider');
  }

  return context;
}

const noop = () => undefined;

/** Creates a fake WorkspaceRuntime for testing and Storybook fixtures. */
export function createFakeWorkspaceRuntime(
  overrides: Partial<WorkspaceRuntime> = {},
): WorkspaceRuntime {
  return {
    openTask: noop,
    openTasks: noop,
    openSession: noop,
    openSessionsView: noop,
    openDoc: noop,
    openDocumentsView: noop,
    openRepository: noop,
    openUncommittedFiles: noop,
    openHistory: noop,
    openWorkflow: noop,
    openFeedback: noop,
    openFindings: noop,
    openCommitChanges: noop,
    openNewSession: noop,
    refresh: noop,
    fullTaskHref: (taskId) => `/specs/fake/tasks/${encodeURIComponent(taskId)}`,
    tasksHref: () => '/specs/fake/tasks',
    canOpenSession: true,
    ...overrides,
  };
}
