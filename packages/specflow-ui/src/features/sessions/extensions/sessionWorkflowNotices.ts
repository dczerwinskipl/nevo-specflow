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
  /** The step attempt the Session was made for; `taskId` for a Task's step. */
  readonly step: { readonly stepId: string; readonly taskId?: string };
  /** The Turn running in the Session now: the Session itself shows that work. */
  readonly runningTurnId?: string;
  /** A message written in the Composer continues the Session's open agent attempt. */
  readonly messageContinuesAttempt: boolean;
  /** The Composer's own command is being sent: another action on the attempt waits for it. */
  readonly composerBusy: boolean;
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
