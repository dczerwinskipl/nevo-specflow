import type { AutomationCause, AutomationStanding } from '@nevo/specflow-contracts/automation';
import type { NotificationCategory, WebPushPayload } from '@nevo/specflow-contracts/notifications';
import type { TurnOutcome } from '@nevo/specflow-contracts/sessions';

import type { NotificationResourceContext } from './store';

export interface NotificationDecision {
  readonly logicalId: string;
  readonly dedupePrefix?: string;
  readonly category: NotificationCategory;
  readonly payload: WebPushPayload;
  readonly context: NotificationResourceContext;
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
  specId?: string,
): WebPushPayload {
  return {
    ...payload,
    title: 'Automation needs attention',
    body: specId
      ? `Automation for ${specId} cannot continue because the agent is unavailable.`
      : 'Automation cannot continue because the agent is unavailable.',
  };
}

export function classifyInteractionNotification(input: {
  readonly sessionId: string;
  readonly turnId: string;
  readonly interactionId: string;
  readonly kind: 'question' | 'permission';
  readonly specId?: string;
}): NotificationDecision {
  const isPermission = input.kind === 'permission';

  return {
    logicalId: `interaction:${input.sessionId}:${input.turnId}:${input.interactionId}`,
    category: 'agent-attention',
    ttlSeconds: 3600,
    urgency: 'high',
    context: {
      sessionId: input.sessionId,
      ...(input.specId ? { specId: input.specId } : {}),
    },
    payload: {
      v: 1,
      category: 'agent-attention',
      title: isPermission ? 'Agent requests permission' : 'Agent asks a question',
      body: input.specId
        ? `Specification ${input.specId} needs your response.`
        : 'A session needs your response.',
      tag: `interaction:${input.interactionId}`,
      url: `/sessions/${encodeURIComponent(input.sessionId)}`,
    },
  };
}

export function classifyTaskChangeNotification(input: {
  readonly specId: string;
  readonly attemptId: string;
  readonly proposalId: string;
  readonly sessionId?: string;
}): NotificationDecision {
  return {
    logicalId: `task-change:${input.specId}:${input.attemptId}:${input.proposalId}`,
    category: 'agent-attention',
    ttlSeconds: 3600,
    urgency: 'high',
    context: {
      specId: input.specId,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    },
    payload: {
      v: 1,
      category: 'agent-attention',
      title: 'Agent proposes a Task change',
      body: `Specification ${input.specId} has a Task change awaiting your decision.`,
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

  return {
    logicalId: `manual-step:${input.specId ?? input.sessionId}:${input.attemptId}:${input.turnId}`,
    category: 'manual-step-finished',
    ttlSeconds: 14_400,
    urgency: 'normal',
    context: {
      sessionId: input.sessionId,
      ...(input.specId ? { specId: input.specId } : {}),
    },
    payload: {
      v: 1,
      category: 'manual-step-finished',
      title: 'Agent step finished',
      body: input.specId
        ? `Specification ${input.specId} is ready for your next action.`
        : 'Your manually started step is ready for review.',
      tag: `manual-step:${input.attemptId}`,
      url: targetUrl,
    },
  };
}

export function classifyAutomationNeedNotification(input: {
  readonly specId: string;
  readonly taskId: string;
  readonly cause: AutomationCause;
  readonly source?: string;
  readonly since?: string;
}): NotificationDecision | undefined {
  if (SUPPRESSED_AUTOMATION_CAUSES.has(input.cause)) {
    return undefined;
  }

  const dedupePrefix = `automation-need:${input.specId}:${input.taskId}:${input.cause}:${input.source ?? 'none'}`;
  const episode = input.since ?? new Date().toISOString();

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
    payload: {
      v: 1,
      category: 'automation-attention',
      title: 'Task needs your attention',
      body: `Task ${input.taskId} in ${input.specId} requires your action.`,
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
}): NotificationDecision | undefined {
  const { standing } = input;
  if (!standing) {
    return undefined;
  }

  const specUrl = `/specs/${encodeURIComponent(input.specId)}`;

  if (standing.kind === 'finished') {
    return {
      logicalId: `automation-finished:${input.specId}:${String(standing.number)}`,
      category: 'automation-completed',
      ttlSeconds: 86_400,
      urgency: 'normal',
      context: { specId: input.specId },
      payload: {
        v: 1,
        category: 'automation-completed',
        title: 'Automation completed',
        body: `Selected work for ${input.specId} is complete.`,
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

  let title = 'Automation needs attention';
  let body = `Specification ${input.specId} cannot continue without intervention.`;

  if (cause === 'provider-limit') {
    if (input.canViewProviderLimits) {
      title = 'Provider limit reached';
      body = `Automation for ${input.specId} is blocked by a provider usage limit.`;
    } else {
      body = `Automation for ${input.specId} cannot continue because the agent is unavailable.`;
    }
  } else if (cause === 'awaiting-confirmation') {
    title = 'Result awaiting confirmation';
    body = `Specification ${input.specId} has a result awaiting confirmation or rejection.`;
  } else if (cause === 'decision-request' || cause === 'decision-not-carried-out') {
    title = 'Decision required';
    body = `Specification ${input.specId} requires your decision to continue.`;
  } else if (cause === 'attempt-commit-failed') {
    title = 'Commit failed';
    body = `An agent attempt commit failed in ${input.specId} and needs intervention.`;
  } else if (cause === 'tasks-need-you' || standing.kind === 'cannot-go-on') {
    title = 'Tasks need your attention';
    body = `Automation for ${input.specId} has tasks that require your action.`;
  } else if (
    cause === 'agent-failed' ||
    cause === 'agent-interrupted' ||
    cause === 'agent-no-result'
  ) {
    title = 'Agent execution interrupted';
    body = `An agent step in ${input.specId} stopped and needs your attention.`;
  }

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
    payload: {
      v: 1,
      category: 'automation-attention',
      title,
      body,
      tag: `automation:${input.specId}`,
      url: specUrl,
    },
  };
}
