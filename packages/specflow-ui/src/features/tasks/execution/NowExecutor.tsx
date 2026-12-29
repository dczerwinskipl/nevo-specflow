import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleStop } from 'lucide-react';
import type { ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import type { AgentNameSource } from '../../../shared/agents/agentDisplayName';
import { productIcons } from '../../../shared/product-icons';
import { useOpenSession } from './agent/useOpenSession';
import { useNowStale } from './now/nowStale';
import { RowCommands, TaskWorkRow, type RowCommand } from './now/TaskWorkRow';

/**
 * Who works on the step now, on the Task's own NOW (and a Specification's own agent step): the
 * Specification NOW's agent-work row ({@link TaskWorkRow}), one pattern for both (owner,
 * 2026-12-11). The state's mark, the state as the row's title in its tone ("Agent working"), one
 * line `tool · time` ("Claude Code · 6 min", "Claude Code · asked 5 minutes ago"), and the commands
 * on the right: the attempt's own decisions (`actions`, the buttons of its state), the Session
 * (Open session, or Answer the question while the agent waits), then the row's `⋯` with Stop agent.
 */
export function NowExecutor({
  agent,
  state,
  title,
  asks,
  line,
  turnEnd,
  at,
  sessionId,
  sessionGone = false,
  sessionLabel,
  sessionInMenu = false,
  actions,
  commands: own = [],
  stop,
  primary,
  subject,
  detail,
  hint,
}: {
  readonly agent: AgentNameSource & { readonly provider: string };
  /** The attempt's state, as the Specification's `activeWorks` names it. */
  readonly state: ActiveWorkState;
  /** The row's title when the state's own would not be true (a result that cannot be confirmed). */
  readonly title?: string | undefined;
  /** What a waiting agent asks for, in the row's line ("asks to change its Task"). */
  readonly asks?: string | undefined;
  /** One line in place of `tool · time`: what the owner's saved answer waits for, for example. */
  readonly line?: ReactNode;
  /** How the Turn of an agent that waits for an answer ended: the row then says when, not "asked". */
  readonly turnEnd?: AgentTurnEnd | undefined;
  /** When that state began (its time: how long it runs, or when it asked, finished, stopped). */
  readonly at: string;
  /** The agent's Session; without one there is no Session command. */
  readonly sessionId?: string | undefined;
  /** The Session no longer exists: said under the line, no Session command. */
  readonly sessionGone?: boolean;
  /** The Session command's label: "Open session" unless the agent waits for an answer. */
  readonly sessionLabel?: string;
  /** The state's own decisions lead (Confirm, Resume agent): the Session moves to the `⋯`. */
  readonly sessionInMenu?: boolean;
  /** The decisions of this state (Confirm and Reject, Resume agent and Take over…), `sm` buttons. */
  readonly actions?: ReactNode;
  /**
   * The decisions of this state as row commands: the leading one a button (the page's primary when
   * `primary`), the others in the row's `⋯` before the Session (owner, 2026-12-15 round 4).
   */
  readonly commands?: readonly RowCommand[];
  /** Stop agent, in the row's `⋯`. */
  readonly stop?: {
    readonly onPress: () => void;
    readonly busy: boolean;
    readonly label?: string;
  };
  /** The Session command is the page's one primary (no decision of this state leads). */
  readonly primary: boolean;
  /** The Task, so the row's `⋯` is named after it ("More for ‹title›"). */
  readonly subject?: string | undefined;
  /** One sentence under the line. */
  readonly detail?: ReactNode;
  /** The state's (i), right after its words. */
  readonly hint?: ReactNode;
}) {
  const { t } = useTranslation();
  const stale = useNowStale();
  const openSession = useOpenSession();
  const session: RowCommand[] =
    sessionId && !sessionGone && openSession
      ? [
          {
            id: 'session',
            label: sessionLabel ?? t('workflowExecution.nowGrammar.openSession'),
            icon: productIcons.session.item,
            onPress: () => openSession(sessionId),
            act: false,
            navigation: true,
            ...(sessionInMenu ? { inMenu: true } : {}),
          },
        ]
      : [];
  const commands: RowCommand[] = [
    ...own,
    ...session,
    ...(stop
      ? [
          {
            id: 'stop',
            label: stop.label ?? t('workflowExecution.nowGrammar.stopAgent'),
            icon: CircleStop,
            onPress: stop.onPress,
            act: true,
            busy: stop.busy,
            inMenu: true,
          } satisfies RowCommand,
        ]
      : []),
  ];
  // While the agent's status is unknown its line says what to do; the Session would not help.
  const gone =
    sessionGone && state !== 'outcome-unknown' ? t('workflowExecution.now.sessionGone') : undefined;

  return (
    <ul className="grid min-w-0" data-now-executor={state}>
      <TaskWorkRow
        own
        work={{
          state,
          activityAt: at,
          ...(turnEnd ? { stop: turnEnd } : {}),
          actor: agent,
          step: { id: '', title: '' },
          taskTitle: subject ?? '',
        }}
        ownTitle={title}
        asks={asks}
        line={line}
        hint={hint}
        detail={
          detail && gone ? (
            <>
              {detail} {gone}
            </>
          ) : (
            (detail ?? gone)
          )
        }
        commands={
          actions || commands.length > 0 ? (
            <>
              {actions}
              <RowCommands
                commands={commands}
                primary={primary && !actions}
                stale={stale}
                splitAlternatives={state === 'stopped'}
                {...(subject ? { subject } : {})}
              />
            </>
          ) : undefined
        }
      />
    </ul>
  );
}
