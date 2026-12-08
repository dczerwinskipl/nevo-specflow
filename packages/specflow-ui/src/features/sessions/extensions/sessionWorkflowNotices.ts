import type { ComponentType } from 'react';
import { defineUiExtensionPoint, type UiContribution } from '../../../app/ui-modules/contracts';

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
  /** The Turn running in the Session now: the Session itself shows that work. */
  readonly runningTurnId?: string;
  /** A message written in the Composer continues the Session's open agent attempt. */
  readonly messageContinuesAttempt: boolean;
  /**
   * The Composer's own send is in flight, kept for a retry, or the last Turn's outcome is unknown:
   * another command on the attempt waits until it is settled.
   */
  readonly composerBusy: boolean;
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
}

/**
 * A notice above the Composer of a Session made for a workflow step (full-session.md "Composer"):
 * the workflow's state of that step and the action it offers there. It renders nothing when it has
 * nothing to say, and leaves no empty band then.
 */
export interface SessionWorkflowNoticeContribution extends UiContribution {
  readonly Component: ComponentType<SessionWorkflowNoticeContext>;
}

export const sessionWorkflowNotices = defineUiExtensionPoint<SessionWorkflowNoticeContribution>(
  'session.workflow.notices',
);
