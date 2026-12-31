import type { NotificationLocale } from '@nevo/specflow-contracts/notifications';

export type NotificationMessageKind =
  | 'question'
  | 'permission'
  | 'awaiting-reply'
  | 'task-change'
  | 'manual-step-finished'
  | 'task-needs-you'
  | 'provider-limit'
  | 'agent-unavailable'
  | 'awaiting-confirmation'
  | 'decision-request'
  | 'attempt-commit-failed'
  | 'tasks-need-you'
  | 'agent-interrupted'
  | 'automation-blocked'
  | 'automation-completed'
  | 'test';

export interface NotificationDisplayNames {
  readonly specTitle?: string;
  readonly taskTitle?: string;
}

export type ReadNotificationDisplayNames = (input: {
  readonly specId?: string;
  readonly taskId?: string;
}) => Promise<NotificationDisplayNames>;

export interface NotificationRenderMeta {
  readonly kind: NotificationMessageKind;
  readonly specTitle?: string;
  readonly taskTitle?: string;
  readonly agentName?: string;
}

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
};

export function formatAgentDisplayName(provider?: string): string | undefined {
  if (!provider) {
    return undefined;
  }

  const normalized = provider.trim().toLowerCase();

  return PROVIDER_DISPLAY_NAMES[normalized];
}

function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }

  return `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildBody(
  actionLine: string,
  context: { readonly specTitle?: string; readonly taskTitle?: string },
): string {
  const spec = context.specTitle?.trim();
  const task = context.taskTitle?.trim();
  const contextLine = spec && task ? `${spec} · ${task}` : (spec ?? task);
  if (!contextLine) {
    return actionLine;
  }

  const maxContext = Math.max(40, 315 - actionLine.length);

  return `${truncateText(contextLine, maxContext)}\n${actionLine}`;
}

export function renderNotificationMessage(
  meta: NotificationRenderMeta,
  locale: NotificationLocale = 'en',
): { readonly title: string; readonly body: string } {
  const agent = meta.agentName?.trim();

  if (locale === 'pl') {
    switch (meta.kind) {
      case 'question':
        return {
          title: `${agent ?? 'Agent'} zadał pytanie`,
          body: buildBody('Odpowiedz, aby agent mógł kontynuować.', meta),
        };
      case 'permission':
        return {
          title: `${agent ?? 'Agent'} prosi o uprawnienia`,
          body: buildBody('Zezwól na operację lub ją odrzuć.', meta),
        };
      case 'awaiting-reply':
        return {
          title: `${agent ?? 'Agent'} czeka na odpowiedź`,
          body: buildBody('Odpowiedz, aby agent mógł kontynuować.', meta),
        };
      case 'task-change':
        return {
          title: `${agent ?? 'Agent'} proponuje zmianę zadania`,
          body: buildBody('Sprawdź proponowaną zmianę.', meta),
        };
      case 'manual-step-finished':
        return {
          title: 'Wynik gotowy do sprawdzenia',
          body: buildBody(`${agent ?? 'Agent'} zakończył pracę.`, meta),
        };
      case 'task-needs-you':
        return {
          title: 'Zadanie wymaga Twojej uwagi',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'provider-limit':
        return {
          title: 'Wyczerpano limit agenta',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'agent-unavailable':
        return {
          title: 'Agent jest niedostępny',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'awaiting-confirmation':
        return {
          title: 'Wynik czeka na potwierdzenie',
          body: buildBody('Zaakceptuj lub odrzuć wynik.', meta),
        };
      case 'decision-request':
        return {
          title: 'Potrzebna jest Twoja decyzja',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'attempt-commit-failed':
        return {
          title: 'Nie udało się zapisać zmian w Git',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'tasks-need-you':
        return {
          title: 'Zadania wymagają Twojej uwagi',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'agent-interrupted':
        return {
          title: 'Praca agenta została przerwana',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'automation-blocked':
        return {
          title: 'Automatyzacja nie może kontynuować',
          body: buildBody('Dalsza praca wymaga Twojej interwencji.', meta),
        };
      case 'automation-completed':
        return {
          title: 'Automatyzacja zakończona',
          body: buildBody('Cały wybrany zakres pracy jest gotowy.', meta),
        };
      case 'test':
        return {
          title: 'Powiadomienia działają',
          body: 'To urządzenie odbiera powiadomienia.',
        };
    }
  }

  switch (meta.kind) {
    case 'question':
      return {
        title: `${agent ?? 'Agent'} has a question`,
        body: buildBody('Reply so the agent can continue.', meta),
      };
    case 'permission':
      return {
        title: `${agent ?? 'Agent'} needs permission`,
        body: buildBody('Allow or deny the requested operation.', meta),
      };
    case 'awaiting-reply':
      return {
        title: `${agent ?? 'Agent'} is waiting for a reply`,
        body: buildBody('Reply so the agent can continue.', meta),
      };
    case 'task-change':
      return {
        title: `${agent ?? 'Agent'} proposes a task change`,
        body: buildBody('Review the proposed change.', meta),
      };
    case 'manual-step-finished':
      return {
        title: 'Result ready for review',
        body: buildBody(
          agent ? `${agent} finished its work.` : 'The agent has finished its work.',
          meta,
        ),
      };
    case 'task-needs-you':
      return {
        title: 'Task needs your attention',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'provider-limit':
      return {
        title: 'Agent usage limit reached',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'agent-unavailable':
      return {
        title: 'Agent is unavailable',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'awaiting-confirmation':
      return {
        title: 'Result awaiting confirmation',
        body: buildBody('Accept or reject the result.', meta),
      };
    case 'decision-request':
      return {
        title: 'Your decision is needed',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'attempt-commit-failed':
      return {
        title: 'Could not commit changes',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'tasks-need-you':
      return {
        title: 'Tasks need your attention',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'agent-interrupted':
      return {
        title: 'Agent execution interrupted',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'automation-blocked':
      return {
        title: 'Automation cannot continue',
        body: buildBody('Your intervention is needed to continue.', meta),
      };
    case 'automation-completed':
      return {
        title: 'Automation completed',
        body: buildBody('All selected work is complete.', meta),
      };
    case 'test':
      return {
        title: 'Notifications are working',
        body: 'This device can receive notifications.',
      };
  }
}
