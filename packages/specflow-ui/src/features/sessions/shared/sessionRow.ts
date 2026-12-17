import type { TFunction } from 'i18next';
import type { SessionListItem } from '@nevo/specflow-contracts/sessions';
import type {
  CompactFactItem,
  CompactFacts,
  InlineFacts,
  SemanticSupporting,
} from '../../../shared/operational-list';
import { formatRelativeTime } from '../../../shared/operations/panel/relativeTime';

/**
 * The agent a Session row names: ids from the Session, display titles resolved by the Runtime
 * (absent when the provider or model is no longer listed). Never joined with the provider
 * catalogue in the UI.
 */
export interface SessionRowAgent {
  readonly providerId: string;
  readonly providerTitle?: string;
  readonly modelId?: string;
  readonly modelTitle?: string;
  /** The model's effort the Session runs with ("high"): it follows the model, as the picker shows it. */
  readonly effort?: string;
}

/** Effective Session readiness (the Runtime's provider projection). */
export type SessionRowReadiness = SessionListItem['readiness'];

/** The provider's name as it names itself, else its id. */
export function sessionProviderName(agent: SessionRowAgent): string {
  return agent.providerTitle ?? agent.providerId;
}

/** The agent fact's width cap; its full name stays in the accessible text. */
const AGENT_FACT_MAX_WIDTH = '16rem';

/**
 * The agent fact (specification-sessions.md "Rows"): the model's title, else its raw id, else the
 * provider, with the model's effort ("Opus 5.5 · high") as the shared agent name puts it.
 * Assistive technology reads the provider too, since the mark showing it is decorative.
 */
export function sessionAgentFact(agent: SessionRowAgent, t: TFunction): CompactFactItem {
  const provider = sessionProviderName(agent);
  const modelName = agent.modelTitle ?? agent.modelId;
  const model = modelName && agent.effort ? `${modelName} · ${agent.effort}` : modelName;

  return model
    ? {
        text: model,
        accessibleText: t('sessions.list.agent', { provider, model }),
        maxWidth: AGENT_FACT_MAX_WIDTH,
        column: 'secondary',
      }
    : { text: provider, maxWidth: AGENT_FACT_MAX_WIDTH, column: 'secondary' };
}

/**
 * A Session row's inline facts, in this order and each omitted when absent (owner, 2026-12-11):
 * what it works on ("Task", "Specification", "Ad hoc"; "3 tasks" when it works on several), the
 * agent, the relative last activity. On a Task's own screen the Task is implied: no first fact for
 * a Session of that Task alone, while one on several Tasks still says how many.
 */
export function sessionRowFacts(
  row: {
    /** The Session's last meaningful activity (`lastActivityAt`), the order its lists use. */
    readonly lastActivityAt?: string;
    readonly agent: SessionRowAgent | undefined;
    /** What it works on; omitted where the screen implies it (a Task's own Sessions). */
    readonly kind?: string;
    /** The Tasks it is associated with: above one, it says how many instead of the kind. */
    readonly taskCount?: number;
  },
  t: TFunction,
  now: number,
  locale: string,
): InlineFacts {
  const ageText = row.lastActivityAt
    ? formatRelativeTime(row.lastActivityAt, now, locale)
    : undefined;
  const age: CompactFactItem | undefined = ageText
    ? { text: ageText, column: 'trailing' }
    : undefined;
  const agentAndAge: CompactFacts = row.agent
    ? age
      ? [sessionAgentFact(row.agent, t), age]
      : [sessionAgentFact(row.agent, t)]
    : age
      ? [age]
      : [];
  const count = row.taskCount ?? 0;
  // Several Tasks is news even where one Task is implied (a Task's own screen): never dropped.
  const what: CompactFactItem | undefined =
    count > 1
      ? {
          text: t('sessions.list.taskCount', { count }),
          accessibleText: t('sessions.list.associatedTasks', { count }),
          column: 'subline',
        }
      : row.kind
        ? { text: row.kind, column: 'subline' }
        : undefined;

  return what === undefined ? agentAndAge : prepend(what, agentAndAge);
}

/** One fact before at most two: the tuple length stays known, so no cast is needed. */
function prepend(
  fact: CompactFactItem,
  rest: readonly [] | readonly [CompactFactItem],
): readonly [CompactFactItem] | readonly [CompactFactItem, CompactFactItem];
function prepend(fact: CompactFactItem, rest: CompactFacts): InlineFacts;
function prepend(fact: CompactFactItem, rest: CompactFacts): InlineFacts {
  if (rest.length === 0) {
    return [fact];
  }

  return rest.length === 1 ? [fact, rest[0]] : [fact, rest[0], rest[1]];
}

/** What a listed Session works on: a Task, its Specification, or nothing (ad hoc). */
export function sessionKindOf(
  item: Pick<SessionListItem, 'association' | 'agentStep'>,
  t: TFunction,
): string | undefined {
  switch (item.association.kind) {
    case 'standalone':
      return t('sessions.list.kind.adHoc');
    case 'specification':
      return item.association.taskIds.length > 0 || item.agentStep?.taskId !== undefined
        ? t('sessions.list.kind.task')
        : t('sessions.list.kind.specification');
    case 'restricted':
      return undefined;
  }
}

/**
 * A Session row's status (specification-sessions.md "Status"): effective Session readiness only,
 * never an Engine attempt fact. A ready Session shows none. A sign-in is provider-wide and resolved
 * in the provider's CLI, so it names the provider and stays muted.
 */
export function sessionRowStatus(
  readiness: SessionRowReadiness,
  agent: SessionRowAgent,
  t: TFunction,
): SemanticSupporting | undefined {
  switch (readiness) {
    case 'ready':
      return undefined;
    case 'requiresAttention':
      return {
        text: t('sessions.list.statusAttention'),
        tone: 'attention',
        icon: 'triangle-alert',
      };
    case 'busy':
      return {
        text: t('sessions.list.statusActive'),
        tone: 'info',
        icon: 'loader',
        iconClassName: 'animate-spin',
      };
    case 'authenticationRequired':
      return {
        text: t('sessions.list.statusAuthentication', { provider: sessionProviderName(agent) }),
        textClassName: 'text-content-muted',
      };
    case 'unknown':
      // Unconfirmed provider (not checked yet or still checking).
      return {
        text: t('sessions.list.statusUnknown'),
        textClassName: 'text-content-muted',
      };
    case 'unavailable':
      return {
        text: t('sessions.list.statusUnavailable'),
        textClassName: 'text-content-muted',
      };
    default: {
      const unhandled: never = readiness;

      return unhandled;
    }
  }
}
