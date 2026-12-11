import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CircleStop } from 'lucide-react';
import { Button, cn, type ButtonProps } from '@nevo/ui';
import type { ActiveWork, ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import { productIcons } from '../../../../shared/product-icons';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import { SessionProviderIcon } from '../../../sessions';
import { personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { NowFacts, NowRow, nowToneText, runningMark, type NowMark } from './NowRows';
import { NOW_STALE_REASON_ID } from './nowStale';

/**
 * Each state's mark and tone, as the Specification's NOW has always shown open attempts
 * (interaction-model.md "Visual conventions"): working spins in the info tone, stopping in the
 * neutral tone; the states that need the owner are in the attention tone with the product's own
 * mark; an unknown outcome is the danger tone; a person working on it is the person mark, no motion.
 */
const LOOK: Record<
  ActiveWorkState,
  { readonly mark: NowMark; readonly tone: keyof typeof nowToneText }
> = {
  working: { mark: runningMark, tone: 'info' },
  stopping: {
    mark: {
      icon: 'loader',
      className: cn(nowToneText.neutral, 'animate-spin motion-reduce:animate-none'),
    },
    tone: 'neutral',
  },
  'waiting-for-owner': {
    mark: { icon: productIcons.session.item, className: nowToneText.attention },
    tone: 'attention',
  },
  'awaiting-confirmation': {
    mark: { icon: productIcons.review, className: nowToneText.attention },
    tone: 'attention',
  },
  interrupted: {
    mark: { icon: 'circle-pause', className: nowToneText.attention },
    tone: 'attention',
  },
  'outcome-unknown': {
    mark: { icon: 'circle-alert', className: nowToneText.danger },
    tone: 'danger',
  },
  'owner-working': {
    mark: { icon: productIcons.ownerWorking, className: nowToneText.info },
    tone: 'info',
  },
};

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
}

/** A row's commands as buttons: the primary filled, never a disabled one. */
export function RowCommands({
  commands,
  primary,
  stale,
}: {
  readonly commands: readonly RowCommand[];
  /** This row holds the page's one primary: its first available command is filled. */
  readonly primary: boolean;
  readonly stale: boolean;
}) {
  const available = (command: RowCommand) => command.disabled !== true && !(command.act && stale);
  const filled = primary ? commands.find(available) : undefined;

  return commands.map((command) => (
    <Button
      key={command.id}
      size="sm"
      variant={command === filled ? 'primary' : 'secondary'}
      {...(command.icon ? { leadingIcon: command.icon } : {})}
      disabled={!available(command) || command.busy === true}
      aria-busy={command.busy === true ? true : undefined}
      // A command the stale page disabled points at the notice that says why.
      aria-describedby={command.act && stale ? NOW_STALE_REASON_ID : undefined}
      onClick={command.onPress}
    >
      {command.label}
    </Button>
  ));
}

/** Whether a row has a command the primary rule may take. */
export const hasAvailableCommand = (commands: readonly RowCommand[], stale: boolean) =>
  commands.some((command) => command.disabled !== true && !(command.act && stale));

/**
 * The commands of a Task's open attempt on the Specification, by its `activeWorks` state: the
 * existing operations (Stop agent, Check outcome) act here; the decisions that need the Task's own
 * facts (Review result, Resume agent, Take over…, Finish ‹step›…) open the Task at its NOW, where
 * the dialog is; Open session and Answer the question open the Session.
 */
export function taskWorkCommands(
  work: ActiveWork,
  t: TFunction,
  handlers: {
    readonly openTask: () => void;
    readonly openSession?: (() => void) | undefined;
    readonly stop: () => void;
    readonly stopping: boolean;
    readonly checkOutcome: () => void;
    readonly checking: boolean;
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
      return [...session(t('workflowExecution.nowGrammar.answerQuestion')), stop];
    case 'awaiting-confirmation':
      return [onTask('review', t('workflowExecution.nowGrammar.reviewResult'))];
    case 'interrupted':
      return [
        onTask('resume', t('workflowExecution.nowGrammar.resumeAgent')),
        onTask('take-over', t('workflowExecution.nowGrammar.takeOver')),
      ];
    case 'outcome-unknown':
      return [
        {
          id: 'check',
          label: t('workflowExecution.nowGrammar.checkOutcome'),
          icon: 'refresh',
          onPress: handlers.checkOutcome,
          // It records the outcome it finds: a state change, disabled on a stale page.
          act: true,
          busy: handlers.checking,
        },
        ...session(t('workflowExecution.nowGrammar.openSession')),
      ];
    case 'owner-working':
      return [
        onTask('finish', t('workflowExecution.nowGrammar.finishStep', { step: work.step.title })),
      ];
  }
}

/** The time phrase of an attempt: how long it runs, or when it asked, finished or stopped. */
function useTimeText() {
  const { i18n } = useTranslation();
  const now = useNow();

  return (work: ActiveWork) => {
    const at = Date.parse(work.activityAt);
    const minutes = Number.isNaN(at) ? 0 : Math.max(1, Math.floor((now - at) / 60_000));
    const duration = new Intl.NumberFormat(i18n.language, {
      style: 'unit',
      unit: minutes < 60 ? 'minute' : 'hour',
      unitDisplay: 'short',
    }).format(minutes < 60 ? minutes : Math.round(minutes / 60));

    return { duration, ago: formatRelativeTime(work.activityAt, now, i18n.language) ?? '' };
  };
}

/** One Task's open attempt as a NOW row of the Specification: the Task opens; its state, its agent. */
export function TaskWorkRow({
  work,
  href,
  onOpenTask,
  commands,
  detail,
  notice,
}: {
  readonly work: ActiveWork;
  readonly href: string;
  readonly onOpenTask: () => void;
  readonly commands: ReactNode;
  /** One sentence under the facts (what an unknown outcome holds). */
  readonly detail?: ReactNode;
  readonly notice?: ReactNode;
}) {
  const { t } = useTranslation();
  const viewer = useViewer();
  const timeOf = useTimeText();
  const look = LOOK[work.state];
  const step =
    work.attempt > 1
      ? t('workflowExecution.now.activeWorks.attempt', {
          step: work.step.title,
          attempt: work.attempt,
        })
      : work.step.title;
  const person = 'actorId' in work.actor ? personLabel(t, work.actor.actorId, viewer) : undefined;
  const state =
    person === undefined || person === t('workflowExecution.actor.you')
      ? t(`workflowExecution.now.activeWorks.state.${work.state}`)
      : t('workflowExecution.now.activeWorks.personWorking', { actor: person });
  const time = t(`workflowExecution.now.activeWorks.time.${work.state}`, timeOf(work));
  const agent = 'actorId' in work.actor ? undefined : work.actor;

  return (
    <NowRow
      data={work.state}
      mark={look.mark}
      title={work.taskTitle}
      open={{ href, onOpen: onOpenTask }}
      facts={<NowFacts parts={[step, { text: state, tone: look.tone }, time]} />}
      {...(agent
        ? {
            executor: (
              <span
                className="flex min-w-0 items-center gap-1.5 text-body-sm text-content-secondary"
                data-now-row-executor=""
              >
                <SessionProviderIcon providerId={agent.provider} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{agentDisplayName(agent)}</span>
              </span>
            ),
          }
        : {})}
      detail={detail}
      notice={notice}
      commands={commands}
    />
  );
}
