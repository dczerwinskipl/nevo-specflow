import type { ComponentType } from 'react';
import type { SecondaryStackDefinition } from '@nevo/ui';
import type { AgentTaskChange, SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { AgentUnavailableOption } from '@nevo/specflow-contracts/workflow';
import { defineUiExtensionPoint, type UiContribution } from '../../../app/ui-modules/contracts';

/** Why the Composer currently holds another attempt command (`composerBusy`). */
export type ComposerBusyReason =
  'sending' | 'pending-message' | 'pending-unreadable' | 'unknown-turn';

/**
 * What the Session screen knows about a Session made for a workflow step: its Specification (from
 * the association), the step attempt it was made for (`session.agentStep`) and its own live state.
 * It knows nothing of the workflow itself: a contribution reads that and decides what to show.
 */
export interface SessionWorkflowNoticeContext {
  readonly sessionId: string;
  readonly specId: string;
  /** The Specification's collection, for a link to it. */
  readonly collection: 'current' | 'archive';
  /**
   * The step attempt the Session was made for (`session.agentStep`): the step, its title as the
   * Session recorded it, the attempt's number, and `taskId` for a Task's step.
   */
  readonly step: {
    readonly stepId: string;
    readonly title: string;
    readonly attempt: number;
    readonly taskId?: string;
  };
  /**
   * The agent step attempts that worked in this Session, oldest first (`session.stepAttempts`),
   * each with the Turn that finished it once it ended.
   */
  readonly attempts: readonly SessionStepAttempt[];
  /**
   * Reads `attempts` again: an attempt the Session's last read did not know as ended yet (its
   * finishing Turn is then known), and `taskChanges`. Cheap to call; call it once per need, not on
   * every render. Settles once they are read, also when the read failed.
   */
  readonly refreshAttempts: () => Promise<void>;
  /** The changes of its own Task the Session's agent attempt proposed to the owner. */
  readonly taskChanges?: {
    readonly attemptId: string;
    /** Oldest first, at most one of them open. */
    readonly changes: readonly AgentTaskChange[];
    /** The caller may allow or deny the open one: a right of the Specification, not of the Session. */
    readonly canAnswer: boolean;
  };
  /** The Turn running in the Session now: the Session itself shows that work. */
  readonly runningTurnId?: string;
  /** A message written in the Composer continues the Session's open agent attempt. */
  readonly messageContinuesAttempt: boolean;
  /**
   * The Composer's own send is in flight, kept for a retry, or the last Turn's outcome is unknown:
   * another command on the attempt waits until it is settled.
   */
  readonly composerBusy: boolean;
  /** Why `composerBusy` is true, so the workflow notice can explain why Resume waits. */
  readonly composerBusyReason?: ComposerBusyReason;
  /** The caller may manage the Session (start its Turns); without it the Session is view-only. */
  readonly canManage: boolean;
  /**
   * A command on the Session's agent attempt starts: the Composer sends nothing until the returned
   * release is called (once, when the command settled), so the two never continue it twice.
   */
  readonly holdComposer: () => () => void;
  /**
   * The attempt cannot be continued now (the notice shows why): the Composer sends no new message
   * that would continue it and shows `reason` (short) in its empty field, until the returned release
   * is called. Typing stays possible, and a kept request is still retried. Stable across renders.
   */
  readonly blockComposer: (reason: string) => () => void;
  /**
   * The stopped attempt waits for the owner's answer: the Composer asks for it in its empty field and
   * its button is the ordinary Send, until the returned release is called. Stable across renders.
   */
  readonly expectAnswer: () => () => void;
  /**
   * Why the agent could not continue with the last message the Composer sent: nothing was sent, and
   * the draft is kept. The notice shows it as it shows a refused Continue.
   */
  readonly messageRefusal?: AgentUnavailableOption;
  /** Forgets `messageRefusal`: it was checked again, or the agent went on. Stable across renders. */
  readonly dismissMessageRefusal: () => void;
  /**
   * Opens a file of the Session's workspace (its current version) in the Session's file viewer:
   * a tab beside the conversation, a pushed screen without a split. Absent: no such viewer here.
   */
  readonly openWorkspaceFile?: (path: string) => void;
}

/** One ended attempt of the Session, at the end of the Turn that finished it. */
export interface SessionWorkflowHistoryContext extends SessionWorkflowNoticeContext {
  /** The attempt (`attempts`) whose finishing Turn this entry ends. */
  readonly attemptId: string;
}

/**
 * Starts a Secondary stack from Session Context: a root tab beside the conversation on a split
 * layout (`openTab`), a push onto the Context flow without one (that flow's `navTo`).
 */
export type OpenSecondaryStack = <
  TRoot extends object,
  TData,
  TPages extends { [K in keyof TPages]: object },
>(
  stack: SecondaryStackDefinition<TRoot, TData, TPages>,
  params: TRoot,
) => Promise<boolean>;

/** What the Session's Context knows of the workflow step the Session was made for. */
export interface SessionWorkflowContext {
  readonly specId: string;
  readonly collection: 'current' | 'archive';
  /** The agent step attempts that worked in this Session, oldest first (`session.stepAttempts`). */
  readonly attempts: readonly SessionStepAttempt[];
  /** See `SessionWorkflowNoticeContext.openWorkspaceFile`. */
  readonly openWorkspaceFile?: (path: string) => void;
}

/** A Context section of the workflow (after Work): what it shows and where its rows open. */
export interface SessionWorkflowContextSectionProps extends SessionWorkflowContext {
  readonly sessionId: string;
  readonly open: OpenSecondaryStack;
}

/**
 * What the workflow says in a Session made for a workflow step (full-session.md "Composer"):
 * - `Component`, above the Composer: the step's state while the owner can act on it here (or it
 *   settles by itself);
 * - `HistoryEntry`, a flat entry of the transcript at the end of the Turn that finished an attempt
 *   (`attemptId`): what became of that attempt once nothing is left to do here. It shows once that
 *   Turn is in the loaded history, and stays there while the owner writes on below it.
 * - `ContextSection`, a section of the Session's Context after Work (full-session.md "Context"),
 *   e.g. the Session's committed attempts.
 * Each renders nothing when it has nothing to say, and leaves no empty band then.
 */
export interface SessionWorkflowNoticeContribution extends UiContribution {
  readonly Component: ComponentType<SessionWorkflowNoticeContext>;
  readonly HistoryEntry?: ComponentType<SessionWorkflowHistoryContext>;
  readonly ContextSection?: ComponentType<SessionWorkflowContextSectionProps>;
}

export const sessionWorkflowNotices = defineUiExtensionPoint<SessionWorkflowNoticeContribution>(
  'session.workflow.notices',
);
