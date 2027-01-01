import { createHash } from 'node:crypto';

import type { AutomationCause, AutomationStanding } from '@nevo/specflow-contracts/automation';
import type {
  NotificationCategory,
  NotificationLocale,
  WebPushPayload,
} from '@nevo/specflow-contracts/notifications';
import type { TurnOutcome } from '@nevo/specflow-contracts/sessions';

import {
  renderNotificationMessage,
  type NotificationMessageKind,
  type NotificationRenderMeta,
} from './messages';
import type { NotificationResourceContext } from './store';

export interface NotificationDecision {
  readonly logicalId: string;
  readonly dedupePrefix?: string;
  readonly category: NotificationCategory;
  readonly payload: WebPushPayload;
  readonly context: NotificationResourceContext;
  readonly meta: NotificationRenderMeta;
  readonly ttlSeconds: number;
  readonly urgency: 'normal' | 'high';
}

const SUPPRESSED_AUTOMATION_CAUSES = new Set<AutomationCause>([
  'agent-asks', // Handled by Session interaction notifications (one question = one notification).
  'agent-stopped', // Explicit owner pause/stop.
  'agent-outcome-unknown', // Wait until settled.
  'attempt-commit-pending', // Handled automatically.
  'answer-saved', // Applied automatically.
  'checkout-busy', // Temporary checkout contention.
  'agent-limit', // Temporary agent-capacity wait.
  'provider-checking', // Routine provider check.
  'person-working', // Person already working on it.
  'context-awaited', // Waiting for another Task's document.
]);

export function redactProviderLimitPayload(
  payload: WebPushPayload,
  meta?: NotificationRenderMeta,
  locale: NotificationLocale = 'en',
): WebPushPayload {
  const rendered = renderNotificationMessage(
    {
      kind: 'agent-unavailable',
      ...(meta?.specTitle ? { specTitle: meta.specTitle } : {}),
      ...(meta?.taskTitle ? { taskTitle: meta.taskTitle } : {}),
    },
    locale,
  );

  return {
    ...payload,
    title: rendered.title,
    body: rendered.body,
  };
}

export function classifyInteractionNotification(input: {
  readonly sessionId: string;
  readonly turnId: string;
  readonly interactionId: string;
  readonly kind: 'question' | 'permission';
  readonly specId?: string;
  readonly specTitle?: string;
  readonly taskTitle?: string;
  readonly agentName?: string;
}): NotificationDecision {
  const kind: NotificationMessageKind = input.kind === 'permission' ? 'permission' : 'question';
  const meta: NotificationRenderMeta = {
    kind,
    ...(input.specTitle ? { specTitle: input.specTitle } : {}),
    ...(input.taskTitle ? { taskTitle: input.taskTitle } : {}),
    ...(input.agentName ? { agentName: input.agentName } : {}),
  };
  const rendered = renderNotificationMessage(meta, 'en');

  const rawTag = `interaction:${input.sessionId}:${input.turnId}:${input.kind}`;
  const tag =
    rawTag.length <= 120
      ? rawTag
      : `interaction:${createHash('sha256').update(rawTag).digest('hex')}`;

  return {
    logicalId: `interaction:${input.sessionId}:${input.turnId}:${input.interactionId}`,
    category: 'agent-attention',
    ttlSeconds: 3600,
    urgency: 'high',
    context: {
      sessionId: input.sessionId,
      ...(input.specId ? { specId: input.specId } : {}),
    },
    meta,
    payload: {
      v: 1,
      category: 'agent-attention',
      title: rendered.title,
      body: rendered.body,
      tag,
      url: `/sessions/${encodeURIComponent(input.sessionId)}`,
    },
  };
}

export function classifyTaskChangeNotification(input: {
  readonly specId: string;
  readonly attemptId: string;
  readonly proposalId: string;
  readonly sessionId?: string;
  readonly specTitle?: string;
  readonly taskTitle?: string;
  readonly agentName?: string;
}): NotificationDecision {
  const meta: NotificationRenderMeta = {
    kind: 'task-change',
    ...(input.specTitle ? { specTitle: input.specTitle } : {}),
    ...(input.taskTitle ? { taskTitle: input.taskTitle } : {}),
    ...(input.agentName ? { agentName: input.agentName } : {}),
  };
  const rendered = renderNotificationMessage(meta, 'en');

  return {
    logicalId: `task-change:${input.specId}:${input.attemptId}:${input.proposalId}`,
    category: 'agent-attention',
    ttlSeconds: 3600,
    urgency: 'high',
    context: {
      specId: input.specId,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    },
    meta,
    payload: {
      v: 1,
      category: 'agent-attention',
      title: rendered.title,
      body: rendered.body,
      tag: `task-change:${input.proposalId}`,
      url: input.sessionId
        ? `/sessions/${encodeURIComponent(input.sessionId)}`
        : `/specs/${encodeURIComponent(input.specId)}`,
    },
  };
}

export function classifyManualStepFinishedNotification(input: {
  readonly sessionId: string;
  readonly turnId: string;
  readonly attemptId?: string;
  readonly specId?: string;
  readonly specTitle?: string;
  readonly taskTitle?: string;
  readonly agentName?: string;
  readonly outcome: TurnOutcome | 'unknown';
  readonly executionOrigin?: 'manual' | 'automation';
  readonly hasSettledResult: boolean;
}): NotificationDecision | undefined {
  if (input.outcome !== 'completed') {
    return undefined;
  }

  if (input.executionOrigin !== 'manual') {
    return undefined;
  }

  if (!input.attemptId || !input.hasSettledResult) {
    return undefined;
  }

  const targetUrl = input.specId
    ? `/specs/${encodeURIComponent(input.specId)}`
    : `/sessions/${encodeURIComponent(input.sessionId)}`;
  const meta: NotificationRenderMeta = {
    kind: 'manual-step-finished',
    ...(input.specTitle ? { specTitle: input.specTitle } : {}),
    ...(input.taskTitle ? { taskTitle: input.taskTitle } : {}),
    ...(input.agentName ? { agentName: input.agentName } : {}),
  };
  const rendered = renderNotificationMessage(meta, 'en');

  return {
    logicalId: `manual-step:${input.specId ?? input.sessionId}:${input.attemptId}:${input.turnId}`,
    category: 'manual-step-finished',
    ttlSeconds: 14_400,
    urgency: 'normal',
    context: {
      sessionId: input.sessionId,
      ...(input.specId ? { specId: input.specId } : {}),
    },
    meta,
    payload: {
      v: 1,
      category: 'manual-step-finished',
      title: rendered.title,
      body: rendered.body,
      tag: `manual-step:${input.attemptId}`,
      url: targetUrl,
    },
  };
}

/**
 * Notify when a manually initiated Turn finishes without producing a workflow proposal (for example
 * when the agent asks a question in plain text instead of an interactive prompt).
 */
export function classifyManualTurnAwaitingReplyNotification(input: {
  readonly sessionId: string;
  readonly turnId: string;
  readonly specId?: string;
  readonly specTitle?: string;
  readonly taskTitle?: string;
  readonly agentName?: string;
  readonly outcome: TurnOutcome | 'unknown';
  readonly executionOrigin?: 'manual' | 'automation';
  readonly hasProposal: boolean;
}): NotificationDecision | undefined {
  if (input.outcome !== 'completed' || input.executionOrigin !== 'manual' || input.hasProposal) {
    return undefined;
  }

  const rawTag = `awaiting-reply:${input.sessionId}:${input.turnId}`;
  const tag =
    rawTag.length <= 120
      ? rawTag
      : `awaiting-reply:${createHash('sha256').update(rawTag).digest('hex')}`;
  const meta: NotificationRenderMeta = {
    kind: 'awaiting-reply',
    ...(input.specTitle ? { specTitle: input.specTitle } : {}),
    ...(input.taskTitle ? { taskTitle: input.taskTitle } : {}),
    ...(input.agentName ? { agentName: input.agentName } : {}),
  };
  const rendered = renderNotificationMessage(meta, 'en');

  return {
    logicalId: `awaiting-reply:${input.sessionId}:${input.turnId}`,
    category: 'agent-attention',
    ttlSeconds: 3600,
    urgency: 'high',
    context: {
      sessionId: input.sessionId,
      ...(input.specId ? { specId: input.specId } : {}),
    },
    meta,
    payload: {
      v: 1,
      category: 'agent-attention',
      title: rendered.title,
      body: rendered.body,
      tag,
      url: `/sessions/${encodeURIComponent(input.sessionId)}`,
    },
  };
}

export function classifyAutomationNeedNotification(input: {
  readonly specId: string;
  readonly taskId: string;
  readonly cause: AutomationCause;
  readonly source?: string;
  readonly since?: string;
  readonly specTitle?: string;
  readonly taskTitle?: string;
}): NotificationDecision | undefined {
  if (SUPPRESSED_AUTOMATION_CAUSES.has(input.cause)) {
    return undefined;
  }

  const dedupePrefix = `automation-need:${input.specId}:${input.taskId}:${input.cause}:${input.source ?? 'none'}`;
  const episode = input.since ?? new Date().toISOString();
  const meta: NotificationRenderMeta = {
    kind: 'task-needs-you',
    ...(input.specTitle ? { specTitle: input.specTitle } : {}),
    ...(input.taskTitle ? { taskTitle: input.taskTitle } : {}),
  };
  const rendered = renderNotificationMessage(meta, 'en');

  return {
    logicalId: `${dedupePrefix}:${episode}`,
    dedupePrefix,
    category: 'automation-attention',
    ttlSeconds: 3600,
    urgency: 'high',
    context: {
      specId: input.specId,
      cause: input.cause,
    },
    meta,
    payload: {
      v: 1,
      category: 'automation-attention',
      title: rendered.title,
      body: rendered.body,
      tag: `automation-need:${input.specId}:${input.taskId}`,
      url: `/specs/${encodeURIComponent(input.specId)}`,
    },
  };
}

export function classifyAutomationStandingNotification(input: {
  readonly specId: string;
  readonly state: 'on' | 'paused' | 'off' | 'unreadable';
  readonly pausedBy?: 'owner' | 'specification-returned';
  readonly standing?: AutomationStanding;
  readonly canViewProviderLimits: boolean;
  readonly specTitle?: string;
}): NotificationDecision | undefined {
  const { standing } = input;
  if (!standing) {
    return undefined;
  }

  const specUrl = `/specs/${encodeURIComponent(input.specId)}`;

  if (standing.kind === 'finished') {
    const meta: NotificationRenderMeta = {
      kind: 'automation-completed',
      ...(input.specTitle ? { specTitle: input.specTitle } : {}),
    };
    const rendered = renderNotificationMessage(meta, 'en');

    return {
      logicalId: `automation-finished:${input.specId}:${String(standing.number)}`,
      category: 'automation-completed',
      ttlSeconds: 86_400,
      urgency: 'normal',
      context: { specId: input.specId },
      meta,
      payload: {
        v: 1,
        category: 'automation-completed',
        title: rendered.title,
        body: rendered.body,
        tag: `automation:${input.specId}:finished`,
        url: specUrl,
      },
    };
  }

  if (input.state === 'paused' && input.pausedBy === 'owner') {
    return undefined;
  }

  if (input.state === 'off') {
    return undefined;
  }

  if (standing.kind === 'running') {
    return undefined;
  }

  if (standing.cause && SUPPRESSED_AUTOMATION_CAUSES.has(standing.cause)) {
    return undefined;
  }

  const cause = standing.cause;
  const dedupePrefix = `automation-blocker:${input.specId}:${standing.kind}:${cause ?? 'none'}:${standing.source ?? 'none'}`;
  const logicalId = `${dedupePrefix}:${standing.since}`;

  let messageKind: NotificationMessageKind = 'automation-blocked';
  if (cause === 'provider-limit') {
    messageKind = input.canViewProviderLimits ? 'provider-limit' : 'agent-unavailable';
  } else if (cause === 'agent-unavailable') {
    messageKind = 'agent-unavailable';
  } else if (cause === 'awaiting-confirmation') {
    messageKind = 'awaiting-confirmation';
  } else if (cause === 'decision-request' || cause === 'decision-not-carried-out') {
    messageKind = 'decision-request';
  } else if (cause === 'attempt-commit-failed') {
    messageKind = 'attempt-commit-failed';
  } else if (cause === 'tasks-need-you' || standing.kind === 'cannot-go-on') {
    messageKind = 'tasks-need-you';
  } else if (
    cause === 'agent-failed' ||
    cause === 'agent-interrupted' ||
    cause === 'agent-no-result'
  ) {
    messageKind = 'agent-interrupted';
  }

  const meta: NotificationRenderMeta = {
    kind: messageKind,
    ...(input.specTitle ? { specTitle: input.specTitle } : {}),
  };
  const rendered = renderNotificationMessage(meta, 'en');

  return {
    logicalId,
    dedupePrefix,
    category: 'automation-attention',
    ttlSeconds: 3600,
    urgency: 'high',
    context: {
      specId: input.specId,
      ...(cause ? { cause } : {}),
    },
    meta,
    payload: {
      v: 1,
      category: 'automation-attention',
      title: rendered.title,
      body: rendered.body,
      tag: `automation:${input.specId}`,
      url: specUrl,
    },
  };
}
