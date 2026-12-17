/*
 * PRESENTATION MOCK ONLY (#418, contract §11): the redesigned hand-off record of the Session
 * conversation. Three rows on the Session Context row's geometry: what happened (with ⋯), the
 * commit (View changes), what's next. The Managed Session renders it through the inert
 * `handoffRecord` preview hook from the facts `AttemptHandoffEntry` already reads (the subject's
 * workflow history); the gallery renders every state of §11.3 from its facts directly.
 */
import type { ReactNode } from 'react';
import { CircleMinus, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import {
  Icon,
  MenuItem,
  OverflowMenu,
  Typography,
  cn,
  fastColorTransitionClassName,
  type IconGlyph,
} from '@nevo/ui';
import type { HandoffRecordInput } from '../../shared/changes-entry';
import { productIcons } from '../../shared/product-icons';
import { contextRowGridClassName } from '../../features/sessions/managed/context/ContextNavigationRow';
import { useAgentTitles } from '../../features/tasks/execution/agent/modelTitles';
import { useOpenSession } from '../../features/tasks/execution/agent/useOpenSession';
import { actorLabel, isFailResult, personLabel } from '../../features/tasks/execution/presentation';
import { useViewer } from '../../features/tasks/execution/useViewer';
import {
  openSubjectLabel,
  useShowStep,
} from '../../features/tasks/contributions/session-conversation/sessionStepState';
import { useCopy } from './viewerState.stories-support';

type Copy = ReturnType<typeof useCopy>;

/** The hand-off marks of Now's Last hand-off, plus the quiet `ended` mark (§11.1). */
export type HandoffMark = 'done' | 'blocking' | 'waiting' | 'ended';

const MARKS: Record<HandoffMark, { readonly name: IconGlyph; readonly className: string }> = {
  done: { name: 'circle-check', className: 'text-status-success' },
  blocking: { name: 'circle-alert', className: 'text-status-attention' },
  waiting: { name: 'clock', className: 'text-status-info' },
  // Ended without a result: a quiet minus, never an empty radio-like circle.
  ended: { name: CircleMinus, className: 'text-content-muted' },
};

/** What a record says, row by row; a row with nothing to say is absent (§11.1). */
export interface HandoffModel {
  readonly mark: HandoffMark;
  /** "Implementation · Done". */
  readonly title: string;
  /** Where the work went: "Handed off to Review". */
  readonly secondary?: string;
  readonly commit?: {
    readonly sha: string;
    /** Only for the variants of §11.2: committed by you, work in progress, only records. */
    readonly note?: string;
    readonly attention?: boolean;
  };
  readonly next?: {
    readonly icon: IconGlyph;
    readonly label: string;
    readonly secondary?: string;
    /** Absent: the row names who took the work and opens nothing (no chevron). */
    readonly open?: () => void;
  };
  /** The ⋯ menu: Open the Specification, Open the Task (a Task's attempt). */
  readonly menu: readonly { readonly label: string; readonly onSelect: () => void }[];
}

/* ------------------------------------------------------------------------------------------------
 * The record.
 * ---------------------------------------------------------------------------------------------- */

/** One row on the Context row geometry: icon track, text with an optional second line, trailing. */
function Row({
  icon,
  label,
  secondary,
  trailing,
  onClick,
  ariaLabel,
}: {
  readonly icon: ReactNode;
  readonly label: ReactNode;
  readonly secondary?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
}) {
  const body = (
    <>
      {/* A two-line row keeps its icon on the first line; a one-line row centres it. */}
      <span
        className={cn(
          'relative flex items-center justify-center',
          secondary ? 'self-start pt-0.5' : undefined,
        )}
      >
        {icon}
      </span>
      <span className="relative grid min-w-0 gap-0.5">
        {label}
        {secondary}
      </span>
      {trailing ?? <span aria-hidden="true" />}
    </>
  );

  return (
    <li className="min-w-0 border-t border-border-subtle first:border-t-0">
      {onClick ? (
        <button
          type="button"
          data-focus-ring="delegated"
          aria-label={ariaLabel}
          onClick={onClick}
          className={cn(
            contextRowGridClassName,
            'group relative cursor-pointer outline-none',
            "before:absolute before:-inset-x-2 before:inset-y-0.5 before:rounded-control before:content-['']",
            'hover:before:bg-surface-hover focus-visible:before:outline-2 focus-visible:before:outline-focus-ring',
            "after:absolute after:inset-x-0 after:top-1/2 after:h-[max(100%,var(--target-size))] after:-translate-y-1/2 after:content-['']",
            fastColorTransitionClassName,
          )}
        >
          {body}
        </button>
      ) : (
        <div className={contextRowGridClassName}>{body}</div>
      )}
    </li>
  );
}

const chevron = (
  <Icon name="chevron-right" size="sm" className="relative text-content-muted" aria-hidden="true" />
);

export function HandoffRecordView({
  model,
  label,
  onViewChanges,
}: {
  readonly model: HandoffModel;
  /** The region's accessible name ("Implementation, attempt 2"). */
  readonly label: string;
  readonly onViewChanges?: (sha: string) => void;
}) {
  const copy = useCopy();
  const mark = MARKS[model.mark];
  const { commit, next } = model;
  const short = commit?.sha.slice(0, 7);
  const cut = model.title.lastIndexOf(' · ');
  const titleStep = cut > 0 ? model.title.slice(0, cut) : model.title;
  const titleResult = cut > 0 ? model.title.slice(cut + 3) : undefined;

  return (
    <section aria-label={label} className="px-4 py-1" data-handoff-record={model.mark}>
      <ul className="grid">
        <Row
          icon={<Icon name={mark.name} size="md" aria-hidden="true" className={mark.className} />}
          label={
            <Typography
              as="span"
              variant="label-md"
              className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-content-primary"
              title={model.title}
            >
              {/* When both do not fit, "· result" goes to a second line; neither is cut unless it
                  alone is wider than the row (§11.1). */}
              <span className="min-w-0 max-w-full truncate">{titleStep}</span>
              {titleResult ? (
                <span className="min-w-0 max-w-full truncate">{`· ${titleResult}`}</span>
              ) : null}
            </Typography>
          }
          {...(model.secondary
            ? {
                secondary: (
                  <Typography
                    as="span"
                    variant="body-sm"
                    className="min-w-0 text-content-muted [overflow-wrap:anywhere]"
                  >
                    {model.secondary}
                  </Typography>
                ),
              }
            : {})}
          trailing={
            model.menu.length > 0 ? (
              // The ⋯ sits on the trailing track, centred on it like the chevrons below.
              <span className="relative -mx-2 flex justify-center self-start">
                <OverflowMenu
                  size="sm"
                  label={model.title}
                  triggerLabel={copy('More actions', 'Więcej akcji')}
                  title={copy('More actions', 'Więcej akcji')}
                >
                  {model.menu.map((item) => (
                    <MenuItem key={item.label} onSelect={item.onSelect}>
                      {item.label}
                    </MenuItem>
                  ))}
                </OverflowMenu>
              </span>
            ) : undefined
          }
        />
        {commit && short ? (
          <Row
            icon={
              <Icon
                name={productIcons.commit}
                size="md"
                aria-hidden="true"
                className="text-content-muted"
              />
            }
            label={
              <span className="flex min-w-0 items-baseline justify-between gap-x-3">
                <Typography as="span" variant="body-md" className="font-mono text-content-primary">
                  {short}
                </Typography>
                <Typography
                  as="span"
                  variant="body-md"
                  className="shrink-0 whitespace-nowrap text-content-link"
                >
                  {copy('View changes', 'Pokaż zmiany')}
                </Typography>
              </span>
            }
            {...(commit.note
              ? {
                  secondary: (
                    <Typography
                      as="span"
                      variant="body-sm"
                      className={cn(
                        'min-w-0',
                        commit.attention ? 'text-status-attention' : 'text-content-muted',
                      )}
                    >
                      {commit.note}
                    </Typography>
                  ),
                }
              : {})}
            // With a note line, the chevron stays on the line of "View changes".
            trailing={
              commit.note ? (
                <span className="relative flex h-5 items-center self-start pt-0.5">{chevron}</span>
              ) : (
                chevron
              )
            }
            ariaLabel={copy(`View changes of commit ${short}`, `Pokaż zmiany commita ${short}`)}
            {...(onViewChanges ? { onClick: () => onViewChanges(commit.sha) } : {})}
          />
        ) : null}
        {next ? (
          <Row
            icon={
              <Icon name={next.icon} size="md" aria-hidden="true" className="text-content-muted" />
            }
            label={
              <Typography
                as="span"
                variant="body-md"
                className="min-w-0 text-content-primary [overflow-wrap:anywhere]"
              >
                {next.label}
              </Typography>
            }
            {...(next.secondary
              ? {
                  secondary: (
                    <Typography
                      as="span"
                      variant="body-sm"
                      className="line-clamp-2 min-w-0 text-content-muted [overflow-wrap:anywhere]"
                    >
                      {next.secondary}
                    </Typography>
                  ),
                }
              : {})}
            {...(next.open
              ? {
                  onClick: next.open,
                  trailing: chevron,
                  ariaLabel: [next.label, next.secondary].filter(Boolean).join(', '),
                }
              : {})}
          />
        ) : null}
      </ul>
    </section>
  );
}

/** The record as a conversation entry: the transcript's bordered container (no shadow). */
export function HandoffEntryFrame({ children }: { readonly children: ReactNode }) {
  return <div className="min-w-0 rounded-composite border border-divider">{children}</div>;
}

/* ------------------------------------------------------------------------------------------------
 * Words.
 * ---------------------------------------------------------------------------------------------- */

/** Secondary lines are phrases: no closing full stop, whatever the source text has. */
const phrase = (text: string) => text.replace(/\.$/, '');

export const handoffWords = (copy: Copy) => ({
  handedTo: (step: string) => copy(`Handed off to ${step}`, `Przekazano do: ${step}`),
  handedToYou: (step: string) => copy(`Handed back to you: ${step}`, `Przekazano Tobie: ${step}`),
  returnedTo: (step: string) => copy(`Returned to ${step}`, `Cofnięte do kroku ${step}`),
  waiting: copy('Waiting for your confirmation', 'Czeka na Twoje potwierdzenie'),
  rejected: copy('Result rejected', 'Wynik odrzucony'),
  proposed: (result: string) => copy(`Proposed: ${result}`, `Proponowany wynik: ${result}`),
  handedThenReturned: (step: string) =>
    copy(`Handed off to ${step}, then returned`, `Przekazano do: ${step}, potem cofnięte`),
  noResult: copy('Ended without a result', 'Zakończona bez wyniku'),
  suspended: copy('Suspended before a result', 'Wstrzymana przed wynikiem'),
  historyUnread: copy('History could not be read', 'Nie udało się odczytać historii'),
  notInHistory: copy('This attempt is not in the history', 'Tej próby nie ma w historii'),
  archived: copy('Specification archived', 'Specyfikacja zarchiwizowana'),
  byOwner: copy('Committed by you', 'Zapisane w commicie przez Ciebie'),
  wip: copy('Work in progress, not verified', 'Praca w toku, niezweryfikowana'),
  recordsOnly: copy('Only SpecFlow records', 'Tylko rekordy SpecFlow'),
  specification: copy('Specification', 'Specyfikacja'),
});

/* ------------------------------------------------------------------------------------------------
 * From the subject's workflow history (the facts AttemptHandoffEntry reads), §11.3.
 * ---------------------------------------------------------------------------------------------- */

type HistoryItem = WorkflowHistory['items'][number];
type AttemptItem = Extract<HistoryItem, { kind: 'attempt' }>;

function successorOf(items: readonly HistoryItem[], sequence: number): HistoryItem | undefined {
  return items.reduce<HistoryItem | undefined>(
    (found, item) =>
      item.sequence > sequence && (found === undefined || item.sequence < found.sequence)
        ? item
        : found,
    undefined,
  );
}

/** The commit row of §11.2, or nothing. */
function commitOf(item: AttemptItem | undefined, words: ReturnType<typeof handoffWords>) {
  const commit = item?.agent?.work.commit;
  if (commit?.state !== 'committed' || !commit.sha) {
    return undefined;
  }

  const unfinished = commit.suspended ?? commit.interrupted;
  if (unfinished) {
    return unfinished.work === 'commit'
      ? { sha: commit.sha, note: words.wip, attention: true }
      : { sha: commit.sha, note: words.recordsOnly };
  }

  return commit.by === 'owner' ? { sha: commit.sha, note: words.byOwner } : { sha: commit.sha };
}

export function deriveHandoff(
  t: TFunction,
  copy: Copy,
  input: HandoffRecordInput,
  routes: {
    readonly openSpecification: () => void;
    readonly openTask: () => void;
    readonly openSession: ((sessionId: string) => void) | undefined;
    readonly viewer: ReturnType<typeof useViewer>;
    readonly titles: ReturnType<typeof useAgentTitles>;
    readonly specificationTitle?: string;
  },
): HandoffModel {
  const words = handoffWords(copy);
  const { attempt, sessionId, taskId } = input;
  const items = input.history?.items ?? [];
  const item = items.find(
    (candidate): candidate is AttemptItem =>
      candidate.kind === 'attempt' &&
      candidate.step === attempt.stepId &&
      candidate.attempt === attempt.attempt,
  );
  const menu = [
    { label: openSubjectLabel(t, undefined), onSelect: routes.openSpecification },
    ...(taskId !== undefined
      ? [{ label: openSubjectLabel(t, taskId), onSelect: routes.openTask }]
      : []),
  ];
  const ended = `${attempt.stepTitle} · ${t('workflowExecution.sessionNotice.history.ended', {
    attempt: attempt.attempt,
  })}`;
  const commit = commitOf(item, words);
  const base = { ...(commit ? { commit } : {}), menu };

  // 17: the history could not be read, or does not have the attempt.
  if (!item) {
    return {
      mark: 'ended',
      title: ended,
      secondary: input.history ? words.notInHistory : words.historyUnread,
      menu,
    };
  }

  const { outcome, transitionTarget: target } = item;
  const returnedTo = (step: string) => {
    const to = items.find((candidate) => candidate.kind === 'attempt' && candidate.step === step);

    return words.returnedTo(to?.kind === 'attempt' ? to.stepTitle : step);
  };

  // 7: the owner returned the work during the attempt.
  if (outcome?.kind === 'returned') {
    return { mark: 'blocking', title: ended, secondary: returnedTo(outcome.to), ...base };
  }

  const decision =
    item.confirmation?.state ??
    (outcome?.kind === 'transition' && item.transitionLabel !== undefined && target === undefined
      ? 'pending'
      : undefined);
  if (outcome?.kind !== 'transition') {
    // 13: not over, it went on in another Session.
    const own = item.actor?.class === 'agent' ? item.actor.details.sessionId : undefined;
    if (outcome === undefined && own !== undefined && own !== sessionId) {
      return {
        mark: 'ended',
        title: ended,
        secondary: phrase(t('workflowExecution.sessionNotice.history.goesOnElsewhere')),
        next: {
          icon: productIcons.session.item,
          label: attempt.stepTitle,
          ...(item.actor
            ? { secondary: actorLabel(t, item.actor, routes.viewer, routes.titles) }
            : {}),
          ...(routes.openSession ? { open: () => routes.openSession?.(own) } : {}),
        },
        menu,
      };
    }

    // 14: ended without a result (suspended: its work-in-progress commit is row 2).
    const work = item.agent?.work.commit;
    const suspended = work?.suspended ?? work?.interrupted;

    return {
      mark: 'ended',
      title: ended,
      secondary: suspended ? words.suspended : words.noResult,
      ...base,
    };
  }

  const result = item.transitionLabel ?? outcome.transition;
  const title = `${attempt.stepTitle} · ${result}`;
  // 9, 10: a result waiting for the owner's confirmation, or rejected.
  if (decision === 'pending') {
    return { mark: 'waiting', title, secondary: words.waiting, ...base };
  }

  // 10: row 1 says what holds now, the rejected result is the secondary line.
  if (decision === 'rejected') {
    return {
      mark: 'blocking',
      title: `${attempt.stepTitle} · ${words.rejected}`,
      secondary: words.proposed(result),
      ...base,
    };
  }

  const mark: HandoffMark = isFailResult(outcome.result) ? 'blocking' : 'done';
  if (!target) {
    return { mark, title, ...base };
  }

  // 11, 12: the workflow completed or was abandoned; the Specification is the way on.
  if (target.kind === 'terminal') {
    const completed = target.outcome === 'completed';
    const forTask = taskId !== undefined;
    const secondary = phrase(
      forTask
        ? t(`workflowExecution.sessionNotice.next.${completed ? 'completedTask' : 'abandonedTask'}`)
        : t(
            `workflowExecution.sessionNotice.next.${completed ? 'completedSpecification' : 'abandonedSpecification'}`,
          ),
    );

    return {
      mark: completed ? mark : 'ended',
      title,
      secondary,
      ...(commit ? { commit } : {}),
      next: {
        icon: productIcons.specification.item,
        label: routes.specificationTitle ?? words.specification,
        secondary: words.specification,
        open: routes.openSpecification,
      },
      // The Specification is row 3; the Task stays in ⋯ (a Task's attempt).
      menu: menu.filter((entry) => entry.onSelect !== routes.openSpecification),
    };
  }

  const handedTo = words.handedTo(target.stepTitle);
  const next = successorOf(items, item.sequence);
  // 6: handed off, then the owner returned before the next step started; row 1 says both.
  if (next?.kind === 'return') {
    return {
      mark: 'blocking',
      title,
      secondary: words.handedThenReturned(target.stepTitle),
      ...base,
      next: { icon: 'undo', label: returnedTo(next.to) },
    };
  }

  const actor = next?.kind === 'attempt' && next.step === target.step ? next.actor : undefined;
  // 3: the next step has not started.
  if (!actor) {
    return { mark, title, secondary: handedTo, ...base };
  }

  if (actor.class === 'human') {
    const person = personLabel(t, actor.details.actorId, routes.viewer);
    // 4: your own attempt of the next step.
    if (person === t('workflowExecution.actor.you')) {
      return { mark, title, secondary: words.handedToYou(target.stepTitle), ...base };
    }

    // 5: another person.
    return {
      mark,
      title,
      secondary: handedTo,
      ...base,
      next: { icon: User, label: target.stepTitle, secondary: person },
    };
  }

  const other = actor.details.sessionId;
  // 2: the next step ran in this Session.
  if (other === sessionId) {
    return {
      mark,
      title,
      secondary: handedTo,
      ...base,
      next: {
        icon: productIcons.session.item,
        label: target.stepTitle,
        secondary: phrase(t('workflowExecution.sessionNotice.history.inThisSession')),
      },
    };
  }

  // 1: the next step's agent ran in another Session (row 3 names the agent, not its role: O9).
  return {
    mark,
    title,
    secondary: handedTo,
    ...base,
    next: {
      icon: productIcons.session.item,
      label: target.stepTitle,
      secondary: actorLabel(t, actor, routes.viewer, routes.titles),
      ...(other !== undefined && routes.openSession
        ? { open: () => routes.openSession?.(other) }
        : {}),
    },
  };
}

/** The record in the real Managed Session, from the facts its entry already read. */
export function SessionHandoffRecord({
  input,
  onViewChanges,
}: {
  readonly input: HandoffRecordInput;
  readonly onViewChanges: (sha: string) => void;
}) {
  const { t } = useTranslation();
  const copy = useCopy();
  const viewer = useViewer();
  const titles = useAgentTitles(input.specId);
  const openSession = useOpenSession();
  const openSpecification = useShowStep(input.specId, undefined, input.collection);
  const openTask = useShowStep(input.specId, input.taskId, input.collection);
  const model = deriveHandoff(t, copy, input, {
    openSpecification,
    openTask,
    openSession,
    viewer,
    titles,
  });

  return (
    <HandoffRecordView
      model={model}
      label={copy(
        `${input.attempt.stepTitle}, attempt ${input.attempt.attempt}`,
        `${input.attempt.stepTitle}, próba ${input.attempt.attempt}`,
      )}
      onViewChanges={onViewChanges}
    />
  );
}

/* ------------------------------------------------------------------------------------------------
 * The gallery: every state of §11.3 and every commit variant of §11.2, in the conversation column.
 * ---------------------------------------------------------------------------------------------- */

const SHA = '37ca67b0e4d1a9c2f8b3e5d7a6c4b2e1f0d9c8a7';
const nothing = () => undefined;

function galleryStates(t: TFunction, copy: Copy) {
  const words = handoffWords(copy);
  const menu = [
    { label: openSubjectLabel(t, undefined), onSelect: nothing },
    { label: openSubjectLabel(t, 't-02'), onSelect: nothing },
  ];
  const ended = (step: string, attempt: number) =>
    `${step} · ${t('workflowExecution.sessionNotice.history.ended', { attempt })}`;
  const commit = { sha: SHA };
  const session = productIcons.session.item;
  const agent = 'Claude · Opus 5.5';
  const done = 'Implementation · Done';
  const handed = words.handedTo('Review');

  const states: { readonly name: string; readonly model?: HandoffModel }[] = [
    {
      name: copy(
        "Handed off, the next step's agent ran in another Session",
        'Przekazano, agent następnego kroku pracował w innej sesji',
      ),
      model: {
        mark: 'done',
        title: done,
        secondary: handed,
        commit,
        next: { icon: session, label: 'Review', secondary: agent, open: nothing },
        menu,
      },
    },
    {
      name: copy(
        'Handed off, the next step ran in this Session',
        'Przekazano, następny krok w tej sesji',
      ),
      model: {
        mark: 'done',
        title: done,
        secondary: handed,
        commit,
        next: {
          icon: session,
          label: 'Review',
          secondary: phrase(t('workflowExecution.sessionNotice.history.inThisSession')),
        },
        menu,
      },
    },
    {
      name: copy('Handed off, the next step not started', 'Przekazano, następny krok nie zaczęty'),
      model: { mark: 'done', title: done, secondary: handed, commit, menu },
    },
    {
      name: copy('Handed back to you', 'Przekazano Tobie'),
      model: { mark: 'done', title: done, secondary: words.handedToYou('Review'), commit, menu },
    },
    {
      name: copy('Handed off to another person', 'Przekazano innej osobie'),
      model: {
        mark: 'done',
        title: done,
        secondary: handed,
        commit,
        next: { icon: User, label: 'Review', secondary: 'anna.nowak' },
        menu,
      },
    },
    {
      name: copy(
        'Handed off, then returned before the next step started',
        'Przekazano, potem cofnięto przed startem następnego kroku',
      ),
      model: {
        mark: 'blocking',
        title: done,
        secondary: words.handedThenReturned('Review'),
        commit,
        next: { icon: 'undo', label: words.returnedTo('Implementation') },
        menu,
      },
    },
    {
      name: copy('Returned during the attempt', 'Cofnięte w trakcie próby'),
      model: {
        mark: 'blocking',
        title: ended('Implementation', 2),
        secondary: words.returnedTo('Implementation'),
        commit,
        menu,
      },
    },
    {
      name: copy('A fail result handed off', 'Wynik fail przekazany'),
      model: {
        mark: 'blocking',
        title: 'Review · Changes required',
        secondary: words.handedTo('Implementation'),
        commit,
        next: { icon: session, label: 'Implementation', secondary: agent, open: nothing },
        menu,
      },
    },
    {
      name: copy('Result waiting for your confirmation', 'Wynik czeka na Twoje potwierdzenie'),
      model: { mark: 'waiting', title: done, secondary: words.waiting, commit, menu },
    },
    {
      name: copy('Result rejected', 'Wynik odrzucony'),
      model: {
        mark: 'blocking',
        title: `Implementation · ${words.rejected}`,
        secondary: words.proposed('Done'),
        commit,
        menu,
      },
    },
    {
      name: copy('Completed the workflow', 'Workflow zakończony'),
      model: {
        mark: 'done',
        title: 'Review · Approved',
        secondary: phrase(t('workflowExecution.sessionNotice.next.completedTask')),
        commit,
        next: {
          icon: productIcons.specification.item,
          label: 'Single sign-on',
          secondary: words.specification,
          open: nothing,
        },
        menu: menu.slice(1),
      },
    },
    {
      name: copy('Abandoned the workflow', 'Workflow porzucony'),
      model: {
        mark: 'ended',
        title: 'Implementation · Abandoned',
        secondary: phrase(t('workflowExecution.sessionNotice.next.abandonedTask')),
        commit,
        next: {
          icon: productIcons.specification.item,
          label: 'Single sign-on',
          secondary: words.specification,
          open: nothing,
        },
        menu: menu.slice(1),
      },
    },
    {
      name: copy('The attempt goes on in another Session', 'Próba trwa w innej sesji'),
      model: {
        mark: 'ended',
        title: ended('Implementation', 2),
        secondary: phrase(t('workflowExecution.sessionNotice.history.goesOnElsewhere')),
        next: { icon: session, label: 'Implementation', secondary: agent, open: nothing },
        menu,
      },
    },
    {
      name: copy('Ended without a result', 'Zakończona bez wyniku'),
      model: {
        mark: 'ended',
        title: ended('Implementation', 2),
        secondary: words.noResult,
        commit,
        menu,
      },
    },
    {
      name: copy(
        'The latest attempt handed off, nothing waits here',
        'Ostatnia próba przekazana, nic tu nie czeka',
      ),
      model: {
        mark: 'done',
        title: done,
        secondary: handed,
        commit,
        next: { icon: session, label: 'Review', secondary: agent, open: nothing },
        menu,
      },
    },
    {
      name: copy(
        'History not read yet: nothing is shown',
        'Historia jeszcze nie wczytana: nic nie jest pokazane',
      ),
    },
    {
      name: copy(
        'History read failed or the attempt missing from it',
        'Nie udało się wczytać historii albo nie ma w niej próby',
      ),
      model: {
        mark: 'ended',
        title: ended('Implementation', 2),
        secondary: words.historyUnread,
        menu,
      },
    },
    {
      name: copy('Archived Specification', 'Zarchiwizowana specyfikacja'),
      model: {
        mark: 'ended',
        title: ended('Implementation', 2),
        secondary: words.archived,
        menu,
      },
    },
  ];

  const variants: { readonly name: string; readonly model: HandoffModel }[] = [
    {
      name: copy('Committed by you', 'Zapisane w commicie przez Ciebie'),
      model: {
        mark: 'done',
        title: done,
        secondary: handed,
        commit: { sha: SHA, note: words.byOwner },
        menu,
      },
    },
    {
      name: copy('Suspended: work in progress', 'Wstrzymana: praca w toku'),
      model: {
        mark: 'ended',
        title: ended('Implementation', 2),
        secondary: words.suspended,
        commit: { sha: SHA, note: words.wip, attention: true },
        menu,
      },
    },
    {
      name: copy('Suspended: records only', 'Wstrzymana: tylko rekordy'),
      model: {
        mark: 'ended',
        title: ended('Implementation', 2),
        secondary: words.suspended,
        commit: { sha: SHA, note: words.recordsOnly },
        menu,
      },
    },
    {
      name: copy(
        'Not committed, pending, failed or no new commit: no commit row',
        'Bez commita, w toku zapisu, błąd zapisu albo nic nowego: bez wiersza commita',
      ),
      model: { mark: 'done', title: done, secondary: handed, menu },
    },
    {
      name: copy('A long step and result at 375', 'Długi krok i wynik przy 375'),
      model: {
        mark: 'done',
        title:
          'Implementation of transactional messaging in every service · Ready for an independent review',
        secondary: words.handedTo('Independent review of the transactional messaging change'),
        commit,
        next: {
          icon: session,
          label: 'Independent review of the transactional messaging change',
          secondary: 'Claude · Opus 5.5 (1M context)',
          open: nothing,
        },
        menu,
      },
    },
  ];

  return { states, variants };
}

/** Every state and commit variant, each labelled with its number, in the conversation's column. */
export function HandoffGallery() {
  const { t } = useTranslation();
  const copy = useCopy();
  const { states, variants } = galleryStates(t, copy);
  const label = copy('Implementation, attempt 2', 'Implementation, próba 2');
  const item = (key: string, name: string, model: HandoffModel | undefined) => (
    <div key={key} className="grid gap-1.5" data-handoff-state={key}>
      <Typography as="h2" variant="label-sm" className="text-content-muted">
        {key} · {name}
      </Typography>
      {model ? (
        <HandoffEntryFrame>
          <HandoffRecordView model={model} label={label} onViewChanges={nothing} />
        </HandoffEntryFrame>
      ) : (
        <Typography as="p" variant="body-sm" className="text-content-muted italic">
          {copy('(no record)', '(brak wpisu)')}
        </Typography>
      )}
    </div>
  );

  return (
    <div className="h-dvh overflow-y-auto bg-workspace-material">
      <div className="mx-auto grid max-w-[720px] gap-5 px-4 py-6">
        {states.map((state, index) => item(String(index + 1), state.name, state.model))}
        <Typography as="h2" variant="title-sm" className="pt-4 text-content-primary">
          {copy('Commit row variants (§11.2)', 'Warianty wiersza commita (§11.2)')}
        </Typography>
        {variants.map((variant, index) => item(`C${index + 1}`, variant.name, variant.model))}
      </div>
    </div>
  );
}
