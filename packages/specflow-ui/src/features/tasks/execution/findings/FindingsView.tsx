import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuNote,
  MenuSeparator,
  MenuTrigger,
  Typography,
} from '@nevo/ui';
import type {
  Finding,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import { LoadingPresentation } from '../../../../app/loading/LoadingPresentation';
import { TextAction } from '../../../../shared/actions';
import { OperationalGroupHeader } from '../../../../shared/operational-list';
import type { WorkflowSubjectRef } from '../api';
import type { PostAction } from '../commitResult';
import { CommitResultNote } from '../CommitResultNote';
import { formatWhen, isViewer as isViewerActor, personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { useWorkflowCommands } from '../useWorkflowCommands';
import { AnswerSummaryBar, type AnswerFilter } from './AnswerSummaryBar';
import {
  answerOfAttempt,
  answerProblemOf,
  answerSummaryOf,
  answeredIn,
  needsAnswer,
  ownAnswerOf,
  ownAttemptOf,
  saysTheSame,
  stepToAnswerIn,
  wordsAbout,
  type OwnAttempt,
} from './answersModel';
import {
  AnswerItems,
  FindingAnswerActions,
  type AnswerInput,
  type AnswerKind,
  type RefusedAnswer,
} from './FindingAnswerActions';
import { FindingAnswerDialog } from './FindingAnswerDialog';
import { FindingDecisionDialog, type FindingDecisionKind } from './FindingDecisionDialog';
import { FindingItem } from './FindingItem';
import { EarlierWords, FindingLine, FindingStanding } from './FindingStanding';
import {
  MARKED_VERIFIED,
  decisionHoldOf,
  findingGroupsOf,
  findingsTurnOf,
  introWayOf,
  leadFindingOf,
  mentionsOf,
  openGroupsOf,
  pendingChangeOf,
  repeatsOf,
  returnedTooOften,
  signalsOf,
  stepTitleIn,
  wayOutOf,
  type FindingGroupKey,
  type NamedFindings,
} from './findingsModel';
import { translateMessage } from '../../../../i18n/message';
import { returnedReason } from '../../overview/attentionWording';
import { useFindingsWay } from './useFindingsWay';
import { useOpenDetails } from './useOpenDetails';

/** The closed findings, read only while the screen is open. */
export type ClosedFindings =
  | { readonly kind: 'loading'; readonly fetching: boolean }
  | { readonly kind: 'failed'; readonly retry: () => void }
  | { readonly kind: 'ready'; readonly findings: readonly Finding[] };

/** What the owner may do with an open finding; unavailable, the menu says why and leads there. */
function FindingMenu({
  id,
  holdReason,
  wayOut,
  startFirst,
  onDecide,
}: {
  readonly id: string;
  readonly holdReason: string | undefined;
  /** Where the reason is dealt with, when that is known. */
  readonly wayOut: { readonly label: string; readonly go: () => void } | undefined;
  /** The title of the step a person starts first to answer the finding, and the way there. */
  readonly startFirst:
    | {
        readonly step: string;
        readonly way: { readonly label: string; readonly go: () => void } | undefined;
      }
    | undefined;
  /** `opener`: the menu's own button, which takes the focus back after a cancelled decision. */
  readonly onDecide: (kind: FindingDecisionKind, opener: HTMLElement | null) => void;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const held = holdReason !== undefined;
  const openerRef = useRef<HTMLButtonElement>(null);

  return (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <IconButton
          ref={openerRef}
          icon="ellipsis"
          size="sm"
          variant="ghost"
          aria-label={t('workflowExecution.findings.menu.label', { id })}
        />
      </MenuTrigger>
      <MenuContent align="end" aria-describedby={held || startFirst ? noteId : undefined}>
        {startFirst ? (
          <>
            <AnswerItems disabled />
            {startFirst.way ? (
              <MenuItem onSelect={startFirst.way.go}>{startFirst.way.label}</MenuItem>
            ) : null}
            <MenuNote id={noteId}>
              {t('workflowExecution.findings.answer.startFirst', { step: startFirst.step })}
            </MenuNote>
            <MenuSeparator />
          </>
        ) : null}
        <MenuItem disabled={held} onSelect={() => onDecide('accept', openerRef.current)}>
          {t('workflowExecution.findings.menu.accept')}
        </MenuItem>
        <MenuItem disabled={held} onSelect={() => onDecide('reject', openerRef.current)}>
          {t('workflowExecution.findings.menu.reject')}
        </MenuItem>
        {held ? (
          <>
            {wayOut ? <MenuItem onSelect={wayOut.go}>{wayOut.label}</MenuItem> : null}
            <MenuSeparator />
            <MenuNote id={noteId}>{holdReason}</MenuNote>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

function FindingGroup({
  group,
  count,
  expanded,
  onToggle,
  children,
}: {
  readonly group: FindingGroupKey;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (count === 0) {
    return null;
  }

  return (
    <section className="grid min-w-0 gap-1" aria-labelledby={`${id}-label`} data-findings={group}>
      <OperationalGroupHeader
        label={t(`workflowExecution.findings.group.${group}`)}
        count={count}
        expanded={expanded}
        onToggle={onToggle}
        headingTag="h3"
        headingId={`${id}-label`}
        {...(expanded ? { controlsId: `${id}-rows` } : {})}
      />
      {expanded ? <div id={`${id}-rows`}>{children}</div> : null}
    </section>
  );
}

const Rows = ({ children }: { readonly children: ReactNode }) => (
  <ul className="m-0 grid min-w-0 list-none p-0">{children}</ul>
);

/**
 * The findings of one run: whose turn it is and the way to what is expected, then the blocking ones,
 * the others, those a result waiting for confirmation raises, and the closed ones. Opened from an
 * attention item, it opens and focuses the one finding its sentence leads to.
 */
export function FindingsView({
  subject,
  projection,
  history,
  closed,
  named = [],
}: {
  readonly subject: WorkflowSubjectRef;
  readonly projection: WorkflowActionProjection;
  /** Names who answered and the steps; a history that cannot be read leaves both neutral. */
  readonly history: WorkflowHistory | undefined;
  readonly closed: ClosedFindings;
  /** The findings the screen was opened for. */
  readonly named?: NamedFindings;
}) {
  const { t, i18n } = useTranslation();
  const viewer = useViewer();
  const wayTo = useFindingsWay(subject);
  const rootRef = useRef<HTMLDivElement>(null);
  const introRef = useRef<HTMLParagraphElement>(null);
  const [deciding, setDeciding] = useState<{
    readonly finding: Finding;
    readonly kind: FindingDecisionKind;
  }>();
  // What the commit of the latest decision left to say, until the next decision.
  const [postActions, setPostActions] = useState<readonly PostAction[]>([]);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const { answerFinding } = useWorkflowCommands(subject);
  const [editing, setEditing] = useState<{
    readonly finding: Finding;
    readonly kind: AnswerKind;
    readonly text: string;
    readonly own: OwnAttempt;
  }>();
  const [savingAnswers, setSavingAnswers] = useState<ReadonlySet<string>>(new Set());
  const [refusedAnswers, setRefusedAnswers] = useState<
    Readonly<
      Record<
        string,
        RefusedAnswer & {
          readonly attempt: OwnAttempt;
          readonly seenAt: string | null;
          readonly answer: AnswerInput;
        }
      >
    >
  >({});
  const [chosenFilter, setChosenFilter] = useState<AnswerFilter>();
  // The list keeps to what needs an answer after the last one was given here: it does not turn into
  // the full one under the person.
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  // What the reader opened or closed; a group they did not touch follows `openGroupsOf`.
  const [touchedGroups, setTouchedGroups] = useState<
    Readonly<Partial<Record<FindingGroupKey, boolean>>>
  >({});
  const findings = projection.findings;
  const target = leadFindingOf(
    named,
    findings?.open ?? [],
    closed.kind === 'ready' ? closed.findings.filter(({ state }) => state !== 'open') : [],
  );
  // The first one found stays the lead: a later projection that closes it leads nowhere else.
  const [lead, setLead] = useState(target);
  if (lead === undefined && target !== undefined) {
    setLead(target);
  }

  const details = useOpenDetails(lead);
  const focused = useRef(false);
  // The rows exist only after a render, and the Secondary focuses its title in the frame after it
  // opened: the finding takes the focus after that, once. It scrolls only as far as it has to, so the
  // introduction stays in view where both fit.
  useEffect(() => {
    if (lead === undefined || focused.current) {
      return;
    }

    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const row = rootRef.current?.querySelector<HTMLElement>(`[data-finding="${lead}"]`);
        if (row) {
          focused.current = true;
          row.scrollIntoView({ block: 'nearest' });
          row.focus({ preventScroll: true });
        }
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [lead]);
  /**
   * The control that was used is gone after a save: the focus stays with the finding's answer, or goes
   * to the next finding once the answered one left the list, and to the introduction after the last.
   */
  const focusAnswer = (id: string) => {
    const focused = document.activeElement;
    const row = rootRef.current?.querySelector<HTMLElement>(`[data-finding="${id}"]`);
    if (focused && focused !== document.body && !row?.contains(focused)) {
      return;
    }

    const rows = [
      ...(rootRef.current?.querySelectorAll<HTMLElement>('[data-finding]') ?? []),
    ].filter((other) => other.querySelector('[data-finding-answer] button'));
    const target = row ?? rows[Math.min(nextRowRef.current, rows.length - 1)];
    (
      target?.querySelector<HTMLElement>('[data-finding-answer] button') ??
      target ??
      introRef.current
    )?.focus();
  };

  /** The place in the list of the finding whose answer is saved: the next one moves there. */
  const nextRowRef = useRef(0);
  const markRow = (id: string) => {
    const rows = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-finding]') ?? [])];
    nextRowRef.current = Math.max(
      0,
      rows.findIndex((row) => row.dataset.finding === id),
    );
  };

  // Saved in its row: the answer's new control is there only after the render that shows the answer,
  // which can follow the one that ends the saving. Until then the focus is given again.
  const savedRef = useRef<{ readonly id: string; readonly before?: Finding }>(undefined);
  useEffect(() => {
    const saved = savedRef.current;
    if (saved && !savingAnswers.has(saved.id)) {
      if (!saved.before || findings?.open.find(({ id }) => id === saved.id) !== saved.before) {
        savedRef.current = undefined;
      }

      focusAnswer(saved.id);
    }
  }, [savingAnswers, findings]);
  // A row can also leave the list with a later read (a lost response, another device): the focus it
  // held goes on in the same way.
  const focusedRef = useRef<string>(undefined);
  useEffect(() => {
    const id = focusedRef.current;
    if (id !== undefined && !rootRef.current?.querySelector(`[data-finding="${id}"]`)) {
      focusedRef.current = undefined;
      focusAnswer(id);
    }
  }, [findings]);
  if (!findings) {
    return null;
  }

  const rowOf = (target: EventTarget) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-finding]') : null;
  const scope = subject.taskId === undefined ? 'specification' : 'task';
  const person = (actorId: string) => personLabel(t, actorId, viewer);
  const isViewer = (actorId: string) => isViewerActor(actorId, viewer);
  const turn = findingsTurnOf(projection, isViewer);
  const own = ownAttemptOf(projection, isViewer);
  const summary = answerSummaryOf(findings.open, own);
  const nextStep = turn?.key === 'ready' ? stepToAnswerIn(projection) : undefined;
  const leadOpen = findings.open.find(({ id }) => id === lead);
  // What still needs the person comes first; a finding the screen was opened for is never hidden.
  const filter: AnswerFilter =
    chosenFilter ??
    (summary &&
    (summary.waiting.length > 0 || handled.size > 0) &&
    !(leadOpen && !needsAnswer(leadOpen) && !handled.has(leadOpen.id))
      ? 'needed'
      : 'all');
  const onlyNeeded = summary !== undefined && filter === 'needed';
  const hold = decisionHoldOf(projection);
  const ended = hold === 'ended';
  const holdReason = hold ? t(`workflowExecution.findings.hold.${hold}`) : undefined;
  const leadTo = (way: ReturnType<typeof wayOutOf>) => {
    const go = wayTo(way);

    return way && go ? { label: t(`workflowExecution.findings.way.${way.kind}`), go } : undefined;
  };

  /** Why the viewer's answer was not saved, unless the finding shows since that it was. */
  const refusalOf = (finding: Finding) => {
    const kept = refusedAnswers[finding.id];
    if (kept?.problem !== 'unknown') {
      return kept;
    }

    const stored = answerOfAttempt(finding, kept.attempt);
    if ((stored?.at ?? null) !== kept.seenAt && saysTheSame(stored, kept.answer)) {
      return undefined;
    }

    // Nothing can be saved again in an attempt that ended.
    return own?.step === kept.attempt.step && own.attempt === kept.attempt.attempt
      ? kept
      : { ...kept, problem: 'ended' as const };
  };

  const introWay = leadTo(introWayOf(projection, turn));
  const wayOut = leadTo(wayOutOf(projection));
  const groups = findingGroupsOf(
    onlyNeeded
      ? {
          open: findings.open.filter(
            (finding) =>
              answeredIn(finding, own) &&
              // An answer that is being saved, or was not, is told at its row.
              (needsAnswer(finding) ||
                savingAnswers.has(finding.id) ||
                refusalOf(finding) !== undefined),
          ),
          closed: { verified: 0, rejected: 0, 'risk-accepted': 0 },
        }
      : findings,
  );
  const hasLead = (list: readonly { readonly id: string }[]) => list.some(({ id }) => id === lead);
  const openGroups = openGroupsOf([
    ...(ended
      ? ([['open', findings.open.length, hasLead(findings.open)]] as const)
      : ([
          ['blocking', groups.blocking.length, hasLead(groups.blocking)],
          ['minor', groups.minor.length, hasLead(groups.minor)],
        ] as const)),
    ['pending', groups.pending.length, false],
    ['closed', groups.closed, Boolean(named[0]?.length) && !hasLead(findings.open)],
  ]);
  /** One that needed an answer has it now; a changed answer leaves the list as it is. */
  const setAnswered = (id: string) => {
    if (findings.open.some((finding) => finding.id === id && needsAnswer(finding))) {
      setHandled((ids) => new Set(ids).add(id));
    }
  };

  /** Saves over the answer the person saw; resolves to what refused it. */
  const saveAnswer = async (
    id: string,
    attempt: OwnAttempt,
    answer: AnswerInput,
    expectedAt: string | null,
  ): Promise<RefusedAnswer | undefined> => {
    try {
      await answerFinding.mutateAsync({
        step: attempt.step,
        attempt: attempt.attempt,
        finding: id,
        answer,
        expectedAt,
      });
      setAnswered(id);

      return undefined;
    } catch (error) {
      return { problem: answerProblemOf(error), error, step: attempt.title };
    }
  };

  const saveInRow = async (finding: Finding, attempt: OwnAttempt, answer: AnswerInput) => {
    const { id } = finding;
    markRow(id);
    const seenAt = answerOfAttempt(finding, attempt)?.at ?? null;
    setSavingAnswers((ids) => new Set(ids).add(id));
    setAnswered(id);
    const refused = await saveAnswer(id, attempt, answer, seenAt);
    setRefusedAnswers(({ [id]: _, ...rest }) =>
      refused ? { ...rest, [id]: { ...refused, attempt, seenAt, answer } } : rest,
    );
    savedRef.current = refused ? { id } : { id, before: finding };
    setSavingAnswers((ids) => new Set([...ids].filter((other) => other !== id)));
  };

  /** The answer line under an open finding: the viewer's actions, and what was not saved. */
  const answerLine = (finding: Finding) => {
    const { id } = finding;
    const offered = answeredIn(finding, own);
    const mine = ownAnswerOf(finding, isViewer);
    const last = own && answerOfAttempt(finding, own);
    const refused = refusalOf(finding);
    if (!offered && !refused) {
      return null;
    }

    return (
      <FindingAnswerActions
        id={id}
        own={mine}
        removable={mine !== undefined && mine === last}
        offered={offered}
        saving={savingAnswers.has(id)}
        refused={
          // Told as changed elsewhere only once the row shows that change.
          refused?.problem === 'elsewhere' && (last?.at ?? null) === refused.seenAt
            ? { ...refused, problem: 'failed' }
            : refused
        }
        onSave={(answer) => own && void saveInRow(finding, own, answer)}
        onEdit={(kind) => {
          if (own) {
            markRow(id);
            setRefusedAnswers(({ [id]: _, ...rest }) => rest);
            setEditing({
              finding,
              kind,
              text: mine?.kind === kind ? (mine.text ?? '') : '',
              own,
            });
          }
        }}
      />
    );
  };

  const groupProps = (group: FindingGroupKey) => {
    const expanded = touchedGroups[group] ?? openGroups.has(group);

    return {
      group,
      expanded,
      onToggle: () => setTouchedGroups((touched) => ({ ...touched, [group]: !expanded })),
    };
  };

  const rowProps = ({ id, text, place }: Pick<Finding, 'id' | 'text' | 'place'>) => ({
    id,
    text,
    place,
    history,
    signals: signalsOf(findings, id),
    open: details.isOpen(id),
    onToggle: () => details.toggle(id),
  });
  // What the result says counts once a saved Confirm is applied, and never after a saved Reject.
  const answered =
    projection.position.kind === 'awaiting-confirmation' &&
    projection.position.answer?.state === 'saved'
      ? projection.position.answer.decision
      : undefined;
  const openRows = (group: readonly Finding[]) => (
    <Rows>
      {group.map((finding) => {
        const change = pendingChangeOf(findings, finding.id);
        const standing = (full: boolean) => (
          <>
            <FindingStanding finding={finding} ended={ended} full={full} />
            {change && answered !== 'reject' ? (
              <FindingLine
                lead={t(
                  `workflowExecution.findings.${answered ? 'pendingAnswered' : 'pending'}.${change.change}`,
                )}
                source={full ? change.text : undefined}
              />
            ) : null}
          </>
        );

        return (
          <FindingItem
            key={finding.id}
            {...rowProps(finding)}
            stepTitle={stepTitleIn(history, finding.step)}
            state={standing(false)}
            details={standing(true)}
            mentions={mentionsOf(finding)}
            // An ended run changes no more: the introduction says so, no row offers anything.
            menu={
              ended ? undefined : (
                <FindingMenu
                  id={finding.id}
                  holdReason={holdReason}
                  wayOut={wayOut}
                  startFirst={
                    nextStep && answeredIn(finding, nextStep)
                      ? { step: nextStep.title, way: introWay }
                      : undefined
                  }
                  onDecide={(kind, opener) => {
                    returnFocusRef.current = opener;
                    setPostActions([]);
                    setDeciding({ finding, kind });
                  }}
                />
              )
            }
          >
            {ended ? null : answerLine(finding)}
          </FindingItem>
        );
      })}
    </Rows>
  );
  const closedRow = (finding: Finding) => {
    if (finding.state === 'open') {
      return null;
    }

    const { reason, by, at } = finding.closed ?? {};
    const when = at && formatWhen(t, at, i18n.language, { timeOnlyToday: true });
    const lead = t(`workflowExecution.findings.closed.${finding.state}`);
    const leadClassName =
      finding.state === 'verified' ? 'text-status-success' : 'text-content-primary';

    return (
      <FindingItem
        key={finding.id}
        {...rowProps(finding)}
        stepTitle={stepTitleIn(history, finding.step)}
        state={<FindingLine lead={lead} leadClassName={leadClassName} />}
        details={
          <>
            <FindingLine
              lead={lead}
              leadClassName={leadClassName}
              said={by?.kind === 'attempt' ? when : undefined}
              source={
                reason === MARKED_VERIFIED
                  ? t('workflowExecution.findings.closed.markedVerified')
                  : reason
              }
            />
            {by?.kind === 'owner' ? (
              <FindingLine lead={t('workflowExecution.findings.closed.byOwner')} said={when} />
            ) : null}
            <EarlierWords words={wordsAbout(finding)} />
          </>
        }
        mentions={[
          { did: 'raised', by: finding },
          ...(by?.kind === 'attempt' ? [{ did: 'closed' as const, by }] : []),
        ]}
      />
    );
  };

  // Whose turn it is comes first: it answers whether the owner has to do anything.
  const repeats = repeatsOf(projection, turn);
  const turnKey =
    turn?.key === 'youWorking' && summary?.waiting.length === 0
      ? 'youAnswered'
      : nextStep && findings.open.some((finding) => answeredIn(finding, nextStep))
        ? 'readyToAnswer'
        : turn?.key;
  const whoseTurn =
    turn && turnKey
      ? t(`workflowExecution.findings.intro.turn.${turnKey}`, {
          step: turn.step,
          actor: turn.actorId === undefined ? undefined : person(turn.actorId),
        })
      : (holdReason ?? t(`workflowExecution.findings.intro.${scope}`));
  const returned = returnedTooOften(projection, turn);
  const intro = returned
    ? translateMessage(t, returnedReason({ kind: scope }, returned))
    : repeats
      ? `${whoseTurn} ${t(`workflowExecution.findings.intro.repeats.${repeats.key}`, { count: repeats.count })}`
      : whoseTurn;

  return (
    <div
      ref={rootRef}
      className="grid min-w-0 gap-3 p-4"
      data-findings-view=""
      onFocus={({ target }) => {
        const id = rowOf(target)?.dataset.finding;
        focusedRef.current = id;
        if (id !== undefined) {
          markRow(id);
        }
      }}
      onBlur={({ target }) => {
        // Left by the person, not removed with its row: that is known only after the render.
        const row = rowOf(target);
        requestAnimationFrame(() => {
          if (
            row?.isConnected &&
            focusedRef.current === row.dataset.finding &&
            !row.contains(document.activeElement)
          ) {
            focusedRef.current = undefined;
          }
        });
      }}
    >
      <div className="grid min-w-0 justify-items-start gap-1 text-body-sm">
        <Typography
          ref={introRef}
          as="p"
          variant="body-sm"
          tabIndex={-1}
          className="text-content-primary outline-none [overflow-wrap:anywhere]"
          data-findings-intro={turn?.key ?? hold ?? ''}
        >
          {intro}
        </Typography>
        {introWay ? (
          <TextAction chevron="navigate" onClick={introWay.go}>
            {introWay.label}
          </TextAction>
        ) : null}
      </div>
      {postActions.length > 0 ? (
        <CommitResultNote
          postActions={postActions}
          done={t('workflowExecution.findings.decision.done')}
        />
      ) : null}
      {summary ? (
        <AnswerSummaryBar
          summary={summary}
          filter={filter}
          onFilterChange={(value) => {
            setHandled(new Set());
            setChosenFilter(value);
          }}
        />
      ) : null}
      {onlyNeeded && groups.blocking.length + groups.minor.length === 0 ? (
        <Typography as="p" variant="body-sm" role="status" className="text-content-secondary">
          {t('workflowExecution.findings.answer.summary.none')}
        </Typography>
      ) : null}
      {ended ? (
        // Nothing can be solved any more, so how serious each one was no longer asks for anything.
        <FindingGroup {...groupProps('open')} count={findings.open.length}>
          {openRows(findings.open)}
        </FindingGroup>
      ) : (
        <>
          <FindingGroup {...groupProps('blocking')} count={groups.blocking.length}>
            {openRows(groups.blocking)}
          </FindingGroup>
          <FindingGroup {...groupProps('minor')} count={groups.minor.length}>
            {openRows(groups.minor)}
          </FindingGroup>
        </>
      )}
      <FindingGroup {...groupProps('pending')} count={groups.pending.length}>
        <Rows>
          {groups.pending.map((finding) => {
            const state = (
              <FindingLine
                lead={t(
                  answered
                    ? `workflowExecution.findings.state.pendingRaisedAnswered.${answered}`
                    : 'workflowExecution.findings.state.pendingRaised',
                )}
              />
            );

            return (
              <FindingItem
                key={finding.id}
                {...rowProps(finding)}
                stepTitle={
                  projection.position.kind === 'awaiting-confirmation'
                    ? projection.position.step.title
                    : projection.heldSuspension?.stepTitle
                }
                state={state}
                details={state}
              />
            );
          })}
        </Rows>
      </FindingGroup>
      <FindingGroup {...groupProps('closed')} count={groups.closed}>
        {closed.kind === 'ready' ? (
          <Rows>{closed.findings.map(closedRow)}</Rows>
        ) : closed.kind === 'loading' ? (
          <div className="p-2">
            <LoadingPresentation
              shape="document"
              label={t('workflowExecution.findings.closed.loading')}
              fetching={closed.fetching}
            />
          </div>
        ) : (
          <div className="grid justify-items-start gap-3 p-2">
            <Typography as="p" variant="body-sm" role="status">
              {t('workflowExecution.findings.closed.failed')}
            </Typography>
            <Button variant="secondary" size="sm" onClick={closed.retry}>
              {t('common.retry')}
            </Button>
          </div>
        )}
      </FindingGroup>
      {deciding ? (
        <FindingDecisionDialog
          key={`${deciding.finding.id}-${deciding.kind}`}
          subject={subject}
          finding={deciding.finding}
          kind={deciding.kind}
          holdReason={holdReason}
          onClose={() => setDeciding(undefined)}
          onDecided={(result) => {
            // The finding left its group, and its menu with it.
            returnFocusRef.current = null;
            setPostActions(result.postActions ?? []);
            setDeciding(undefined);
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const opener = returnFocusRef.current;
            (opener?.isConnected ? opener : introRef.current)?.focus();
          }}
        />
      ) : null}
      {editing ? (
        <FindingAnswerDialog
          key={`${editing.finding.id}-${editing.kind}`}
          {...editing}
          live={findings.open.find(({ id }) => id === editing.finding.id)}
          current={own?.step === editing.own.step && own.attempt === editing.own.attempt}
          onSave={async (answer, expectedAt) => {
            const refused = await saveAnswer(editing.finding.id, editing.own, answer, expectedAt);
            if (!refused) {
              setEditing(undefined);
            }

            return refused;
          }}
          onSaved={() => {
            setAnswered(editing.finding.id);
            setEditing(undefined);
          }}
          onClose={() => setEditing(undefined)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            requestAnimationFrame(() => focusAnswer(editing.finding.id));
          }}
        />
      ) : null}
    </div>
  );
}
