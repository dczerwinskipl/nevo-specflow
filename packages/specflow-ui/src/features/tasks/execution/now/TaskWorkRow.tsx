import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ArrowLeftRight, CircleStop } from 'lucide-react';
import {
  Button,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  SplitButton,
  type ButtonProps,
} from '@nevo/ui';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { productIcons } from '../../../../shared/product-icons';
import { agentNameParts, type AgentNameSource } from '../../../../shared/agents/agentDisplayName';
import {
  formatDuration,
  formatRelativeTime,
  useNow,
} from '../../../../shared/operations/panel/relativeTime';
import { personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { activeWorkLook, activeWorkText } from '../../read-model';
import { NowFacts, NowRow } from './NowRows';

export { activeWorkLook };
import { NOW_STALE_REASON_ID } from './nowStale';
import { stopCauseText } from '../agent/stopCause';

/** The commands a row offers; each says whether it changes state (disabled on a stale page). */
export interface RowCommand {
  readonly id: string;
  readonly label: string;
  readonly icon?: ButtonProps['leadingIcon'];
  readonly onPress: () => void;
  /** Changes state: disabled while the page is stale. Navigation stays live. */
  readonly act: boolean;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  /** Its shorter label under way ("Checking…") must not move it to another line of the row. */
  readonly keepsWidth?: boolean;
  /** A less important operation (Stop agent): in the row's `⋯`, never a button of its own. */
  readonly inMenu?: boolean;
  /** Why a disabled command waits, when one shared line above the rows says it (its id). */
  readonly describedBy?: string;
  /**
   * A `⋯` item's short second line, muted: why a disabled item cannot run now ("Usage limit ·
   * 14:20"), or why an available one is not the lead ("Provider refused to resume").
   */
  readonly hint?: string;
  /**
   * Goes somewhere rather than acting on the attempt (Open session): in the `⋯` it is the last
   * group, after a separator.
   */
  readonly navigation?: boolean;
}

/**
 * The `⋯` items in their groups: the state's other operations first, then the places to go (Open
 * session), a separator between the two groups only (owner, 2026-12-15, the Session header's menu).
 */
function menuGroups(menu: readonly RowCommand[]): readonly (readonly RowCommand[])[] {
  return [
    menu.filter((command) => command.navigation !== true),
    menu.filter((command) => command.navigation === true),
  ].filter((group) => group.length > 0);
}

/** A row's commands as buttons, then its `⋯`: the primary filled, never a disabled one. */
export function RowCommands({
  commands,
  primary,
  stale,
  subject,
  splitAlternatives = false,
}: {
  readonly commands: readonly RowCommand[];
  /** This row holds the page's one primary: its first available command is filled. */
  readonly primary: boolean;
  readonly stale: boolean;
  /** The row's Task, so its `⋯` is named after it ("More for ‹title›"), not alike on every row. */
  readonly subject?: string;
  /** Place operational alternatives (non-navigation `inMenu` commands) into a SplitButton menu. */
  readonly splitAlternatives?: boolean;
}) {
  const { t } = useTranslation();
  const available = (command: RowCommand) => command.disabled !== true && !(command.act && stale);
  const buttons = commands.filter((command) => command.inMenu !== true);
  const menu = commands.filter((command) => command.inMenu === true);
  const operationalMenu =
    splitAlternatives && buttons.length === 1
      ? menu.filter((command) => command.navigation !== true)
      : [];
  const useSplit = operationalMenu.length > 0;
  const overflowMenu = useSplit ? menu.filter((command) => command.navigation === true) : menu;
  const filled = primary ? buttons.find(available) : undefined;
  const splitLead = useSplit ? buttons[0] : undefined;

  return (
    <>
      {splitLead ? (
        <SplitButton
          size="sm"
          variant={splitLead === filled ? 'primary' : 'secondary'}
          {...(splitLead.icon ? { leadingIcon: splitLead.icon } : {})}
          disabled={!available(splitLead) || splitLead.busy === true}
          aria-busy={splitLead.busy === true ? true : undefined}
          aria-describedby={
            splitLead.act && stale ? NOW_STALE_REASON_ID : (splitLead.describedBy ?? undefined)
          }
          onClick={splitLead.onPress}
          menu={
            <>
              {operationalMenu.map((command) => (
                <MenuItem
                  key={command.id}
                  {...(command.icon ? { leadingIcon: command.icon } : {})}
                  {...(command.hint ? { description: command.hint } : {})}
                  disabled={!available(command) || command.busy === true}
                  onSelect={command.onPress}
                >
                  {command.label}
                </MenuItem>
              ))}
            </>
          }
          menuTriggerLabel={t('workflowExecution.execution.alternatives.trigger')}
        >
          {splitLead.label}
        </SplitButton>
      ) : (
        buttons.map((command) => (
          <Button
            key={command.id}
            size="sm"
            className={command.keepsWidth ? 'min-w-[8.5rem]' : undefined}
            variant={command === filled ? 'primary' : 'secondary'}
            {...(command.icon ? { leadingIcon: command.icon } : {})}
            disabled={!available(command) || command.busy === true}
            aria-busy={command.busy === true ? true : undefined}
            // A command the stale page disabled points at the notice that says why.
            aria-describedby={
              command.act && stale ? NOW_STALE_REASON_ID : (command.describedBy ?? undefined)
            }
            onClick={command.onPress}
          >
            {command.label}
          </Button>
        ))
      )}
      {overflowMenu.length > 0 ? (
        // The row's own `⋯` (`NowRow` keeps it in the row's top-right corner).
        <span className="flex" data-now-row-menu="">
          <Menu modal={false}>
            <MenuTrigger asChild>
              <IconButton
                icon="ellipsis"
                size="sm"
                variant="ghost"
                aria-label={
                  subject
                    ? t('workflowExecution.now.rowOperations', { title: subject })
                    : t('workflowExecution.now.operations')
                }
              />
            </MenuTrigger>
            {/* The shared menu of the Session header: icons that match the buttons, a separator
                between groups, a disabled item's reason on its second line, no heading. */}
            <MenuContent align="end" className="w-auto min-w-48 max-w-72">
              {menuGroups(overflowMenu).map((group, index) => (
                <Fragment key={group[0]!.id}>
                  {index > 0 ? <MenuSeparator /> : null}
                  {group.map((command) => (
                    <MenuItem
                      key={command.id}
                      {...(command.icon ? { leadingIcon: command.icon } : {})}
                      {...(command.hint ? { description: command.hint } : {})}
                      disabled={!available(command) || command.busy === true}
                      onSelect={command.onPress}
                    >
                      {command.label}
                    </MenuItem>
                  ))}
                </Fragment>
              ))}
            </MenuContent>
          </Menu>
        </span>
      ) : null}
    </>
  );
}

/** Whether a row has a button the primary rule may take (a `⋯` operation never is the primary). */
export const hasAvailableCommand = (commands: readonly RowCommand[], stale: boolean) =>
  commands.some(
    (command) => command.inMenu !== true && command.disabled !== true && !(command.act && stale),
  );

/**
 * The commands of a Task's open attempt on the Specification, by its `activeWorks` state: Stop,
 * Check outcome and Resume agent act here; Review result, Take over… and Finish ‹step›… open the
 * Task at its NOW, where their required facts and dialogs live. Open session opens the Session.
 */
export function taskWorkCommands(
  work: ActiveWork,
  t: TFunction,
  handlers: {
    readonly openTask: () => void;
    readonly reviewResult?: (() => void) | undefined;
    readonly resumeAgent?: (() => void) | undefined;
    readonly resuming?: boolean;
    readonly openSession?: (() => void) | undefined;
    readonly stop: () => void;
    readonly stopping: boolean;
    readonly checkOutcome: () => void;
    readonly checking: boolean;
    /** Switch agent… for a stopped attempt: the dialog, straight from the row. */
    readonly switchAgent?: (() => void) | undefined;
    readonly switching?: boolean;
    /**
     * Resume agent is blocked now (its provider cannot start an agent, by its own limit): its
     * short reason ("Usage limit · 14:20"); Switch agent… then leads (owner, round 4).
     */
    readonly resumeBlocked?: string | undefined;
    /**
     * Resume agent can run, but Switch agent… leads: the short reason. The provider refused to
     * resume the conversation (ADR 0036, "Provider refused to resume"), or the limit that stopped
     * the attempt still reads 100%. Resume agent stays available in the ⋯ with it.
     */
    readonly resumeBehind?: string | undefined;
    /**
     * The stopped agent waits for the owner's answer in its Session (`shownWorkState`): the way
     * there leads, resuming without an answer is in the ⋯.
     */
    readonly answerInSession?: boolean;
    /**
     * An unfinished Git operation holds the agent (said once above the rows): nothing resumes or
     * switches it, so its Session leads. `anyone`: it holds Take over too.
     */
    readonly gitHold?: { readonly anyone: boolean } | undefined;
  },
): readonly RowCommand[] {
  const session = (label: string): RowCommand[] =>
    handlers.openSession
      ? [
          {
            id: 'session',
            label,
            icon: productIcons.session.item,
            onPress: handlers.openSession,
            act: false,
            navigation: true,
          },
        ]
      : [];
  const stop: RowCommand = {
    id: 'stop',
    label: t('workflowExecution.nowGrammar.stopAgent'),
    icon: CircleStop,
    onPress: handlers.stop,
    act: true,
    busy: handlers.stopping,
    // Stopping is the rare operation: the row's `⋯` (owner, 2026-12-11).
    inMenu: true,
  };
  const onTask = (id: string, label: string): RowCommand => ({
    id,
    label,
    onPress: handlers.openTask,
    act: false,
  });

  switch (work.state) {
    case 'working':
      return [...session(t('workflowExecution.nowGrammar.openSession')), stop];
    case 'stopping':
      return session(t('workflowExecution.nowGrammar.openSession'));
    case 'waiting-for-owner':
      // A question, a permission or a change of the Task: which one, its Session says. A change of
      // the Task waits for its answer also once the Turn ended: then nothing runs that could stop.
      return [
        ...session(t('workflowExecution.nowGrammar.openSession')),
        ...(work.turnEnded ? [] : [stop]),
      ];
    case 'awaiting-confirmation':
      return [
        handlers.reviewResult
          ? {
              id: 'review',
              label: t('workflowExecution.nowGrammar.reviewResult'),
              onPress: handlers.reviewResult,
              act: false,
            }
          : onTask('review', t('workflowExecution.nowGrammar.reviewResult')),
      ];
    case 'answer-saved':
      // It is applied by itself; the row itself opens the Task, where Withdraw is.
      return [];
    case 'stopped': {
      const limited = handlers.resumeBlocked !== undefined && handlers.switchAgent !== undefined;
      const behind = handlers.resumeBehind !== undefined && handlers.switchAgent !== undefined;
      const blocked = limited || behind;
      const resume: RowCommand = {
        id: 'resume',
        label: handlers.resuming
          ? t('workflowExecution.nowGrammar.starting')
          : t('workflowExecution.nowGrammar.resumeAgent'),
        onPress: handlers.resumeAgent ?? handlers.openTask,
        act: handlers.resumeAgent !== undefined,
        busy: handlers.resuming === true,
        icon: 'circle-play',
        ...(limited
          ? { disabled: true, hint: handlers.resumeBlocked, inMenu: true }
          : behind
            ? { hint: handlers.resumeBehind, inMenu: true }
            : {}),
      };
      const switchAgent: RowCommand[] = handlers.switchAgent
        ? [
            {
              id: 'switch',
              label: t('switchAgent.action'),
              icon: ArrowLeftRight,
              onPress: handlers.switchAgent,
              act: true,
              busy: handlers.switching === true,
              ...(blocked ? {} : { inMenu: true }),
            },
          ]
        : [];
      const takeOver: RowCommand = {
        ...onTask('take-over', t('workflowExecution.nowGrammar.takeOver')),
        icon: productIcons.ownerWorking,
        inMenu: true,
      };

      // The stopped agent's Session stays one step away, in the ⋯ (as on the Task's own Now).
      const openSession = session(t('workflowExecution.nowGrammar.openSession')).map((command) => ({
        ...command,
        inMenu: true,
      }));

      const answer = session(t('workflowExecution.agentAttempt.waiting.open.answer'));
      if (handlers.gitHold) {
        return [
          ...(handlers.answerInSession
            ? answer
            : session(t('workflowExecution.nowGrammar.openSession'))),
          ...(handlers.gitHold.anyone ? [] : [takeOver]),
        ];
      }

      if (handlers.answerInSession && handlers.openSession) {
        return [
          ...answer,
          {
            ...resume,
            label: t('workflowExecution.agentAttempt.continueWithoutAnswer'),
            inMenu: true,
          },
          ...switchAgent,
          takeOver,
        ];
      }

      return blocked
        ? [...switchAgent, resume, takeOver, ...openSession]
        : [resume, ...switchAgent, takeOver, ...openSession];
    }

    case 'outcome-unknown':
      return [
        work.unrecorded
          ? // There is no Turn to check: the Task says how to go on.
            onTask('open', t('automation.action.openTask'))
          : {
              id: 'check',
              label: handlers.checking
                ? t('workflowExecution.agent.checkingAgain')
                : t('workflowExecution.nowGrammar.checkOutcome'),
              icon: 'refresh',
              onPress: handlers.checkOutcome,
              // It records the outcome it finds: a state change, disabled on a stale page.
              act: true,
              busy: handlers.checking,
              keepsWidth: true,
            },
        ...session(t('workflowExecution.nowGrammar.openSession')).map((command) => ({
          ...command,
          inMenu: true,
        })),
      ];
    case 'owner-working':
      return [
        onTask('finish', t('workflowExecution.nowGrammar.finishStep', { step: work.step.title })),
      ];
  }
}

/**
 * The time phrase of an attempt: how long a running one runs, short ("6 min", owner reference), or
 * when it asked, finished or stopped, with the one relative-time formatter every list uses.
 */
export function useTimeText() {
  const { i18n } = useTranslation();
  const now = useNow();

  return (work: Pick<ActiveWork, 'activityAt'>) => ({
    duration: formatDuration(work.activityAt, now, i18n.language) ?? '',
    ago: formatRelativeTime(work.activityAt, now, i18n.language) ?? '',
  });
}

/** What an agent-work row reads: an `activeWorks` entry, or the Task's own attempt in its terms. */
export type WorkRowSource = Pick<
  ActiveWork,
  'state' | 'activityAt' | 'step' | 'taskTitle' | 'stop' | 'answer'
> & {
  readonly actor: ActiveWork['actor'] | (AgentNameSource & { readonly provider: string });
};

/**
 * One Task's open attempt as a NOW row: the one agent-work row of both screens (owner, 2026-12-11).
 * On the Specification the Task is the row's link and its line `step · state · time` (a running
 * agent names its tool instead of the state). On the Task's own NOW (`own`, the step is the
 * heading) the state leads in its tone and the line is `tool · time` ("Agent working", "Claude
 * Code · 6 min"). The commands are the caller's.
 */
export function TaskWorkRow({
  work,
  ownTitle,
  own = false,
  asks,
  line,
  href,
  onOpenTask,
  commands,
  detail,
  detailHint,
  hint,
  notice,
}: {
  readonly work: WorkRowSource;
  readonly own?: boolean;
  readonly href?: string;
  /** On the Task's own NOW: the title when the state's own would not be true. */
  readonly ownTitle?: string | undefined;
  /** On the Task's own NOW: what a waiting agent asks for, when more is known than that it asked. */
  readonly asks?: string | undefined;
  /** On the Task's own NOW: one line in place of the facts. */
  readonly line?: ReactNode;
  readonly onOpenTask?: () => void;
  readonly commands: ReactNode;
  /** One sentence under the facts (what to do about an unknown outcome). */
  readonly detail?: ReactNode;
  /** The (i) of that sentence, right after it. */
  readonly detailHint?: ReactNode;
  /** The state's (i), right after its words. */
  readonly hint?: ReactNode;
  readonly notice?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const viewer = useViewer();
  const timeOf = useTimeText();
  const now = useNow();
  const look = activeWorkLook[work.state];
  const person = 'actorId' in work.actor ? personLabel(t, work.actor.actorId, viewer) : undefined;
  const state =
    person === undefined || person === t('workflowExecution.actor.you')
      ? activeWorkText(t, work)
      : t('workflowExecution.now.activeWorks.personWorking', { actor: person });
  // One facts line (owner, 2026-12-11): a result waiting for confirmation, or answered, says no time, so the row
  // reads like the others and stays one line on a phone.
  const time =
    work.state === 'awaiting-confirmation' || work.state === 'answer-saved'
      ? undefined
      : // An agent that ended its Turn may not have asked anything: only when it ended is true.
        asks || (work.state === 'waiting-for-owner' && work.stop)
        ? timeOf(work).ago
        : t(`workflowExecution.now.activeWorks.time.${work.state}`, timeOf(work));
  const agent = 'actorId' in work.actor ? undefined : work.actor;
  const tool = agent ? agentNameParts(agent).provider : undefined;
  // Agent working is what the In progress group already says: the provider names who works.
  const running = work.state === 'working';
  // On the Specification a stopped row says why its agent stopped, under its facts line (the
  // Task's own NOW says it in its note); the reset only while it is ahead.
  const stopped =
    !own && work.state === 'stopped' && work.stop
      ? stopCauseText(t, work.stop, i18n.language, now, tool)
      : undefined;
  const stopDetail = stopped
    ? stopped.reset
      ? `${stopped.text} ${stopped.reset}`
      : stopped.text
    : undefined;

  return (
    <NowRow
      data={work.state}
      mark={look.mark}
      title={
        own ? (
          <>
            {ownTitle ?? state}
            {hint}
          </>
        ) : (
          work.taskTitle
        )
      }
      {...(own ? { titleTone: look.tone } : {})}
      {...(!own && href && onOpenTask
        ? { open: { href, onOpen: onOpenTask }, titleLink: (hint ?? detailHint) !== undefined }
        : {})}
      // Its line stays whole on a phone: the commands go under it.
      {...(line ? { titleLink: true } : {})}
      facts={
        line ? (
          <span className="text-content-secondary">{line}</span>
        ) : (
          <NowFacts
            parts={
              own
                ? [tool, asks, time]
                : [
                    work.step.title,
                    // One line (owner, 2026-12-11): a running attempt names its tool (never the
                    // model, the Session's detail), any other state names itself.
                    running ? tool : { text: state, tone: look.tone, hint },
                    time,
                  ]
            }
          />
        )
      }
      detail={
        detailHint ? (
          <>
            {detail}
            {detailHint}
          </>
        ) : (
          (detail ?? stopDetail)
        )
      }
      notice={notice}
      commands={commands}
    />
  );
}
