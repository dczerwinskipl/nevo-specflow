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
import { personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { FindingDecisionDialog, type FindingDecisionKind } from './FindingDecisionDialog';
import { FindingItem } from './FindingItem';
import { FindingLine, FindingStanding } from './FindingStanding';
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
  signalsOf,
  stepTitleIn,
  wayOutOf,
  type FindingGroupKey,
  type NamedFindings,
} from './findingsModel';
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
  onDecide,
}: {
  readonly id: string;
  readonly holdReason: string | undefined;
  /** Where the reason is dealt with, when that is known. */
  readonly wayOut: { readonly label: string; readonly go: () => void } | undefined;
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
      <MenuContent align="end" aria-describedby={held ? noteId : undefined}>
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
  const { t } = useTranslation();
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
  if (!findings) {
    return null;
  }

  const scope = subject.taskId === undefined ? 'specification' : 'task';
  const person = (actorId: string) => personLabel(t, actorId, viewer);
  const turn = findingsTurnOf(
    projection,
    (actorId) => person(actorId) === t('workflowExecution.actor.you'),
  );
  const hold = decisionHoldOf(projection);
  const ended = hold === 'ended';
  const holdReason = hold ? t(`workflowExecution.findings.hold.${hold}`) : undefined;
  const leadTo = (way: ReturnType<typeof wayOutOf>) => {
    const go = wayTo(way);

    return way && go ? { label: t(`workflowExecution.findings.way.${way.kind}`), go } : undefined;
  };

  const introWay = leadTo(introWayOf(projection, turn));
  const wayOut = leadTo(wayOutOf(projection));
  const groups = findingGroupsOf(findings);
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
  const openRows = (group: readonly Finding[]) => (
    <Rows>
      {group.map((finding) => {
        const change = pendingChangeOf(findings, finding.id);
        const standing = (full: boolean) => (
          <>
            <FindingStanding finding={finding} ended={ended} full={full} history={history} />
            {change ? (
              <FindingLine
                lead={t(`workflowExecution.findings.pending.${change.change}`)}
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
                  onDecide={(kind, opener) => {
                    returnFocusRef.current = opener;
                    setPostActions([]);
                    setDeciding({ finding, kind });
                  }}
                />
              )
            }
          />
        );
      })}
    </Rows>
  );
  const closedRow = (finding: Finding) => {
    if (finding.state === 'open') {
      return null;
    }

    const { reason, by } = finding.closed ?? {};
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
              source={
                reason === MARKED_VERIFIED
                  ? t('workflowExecution.findings.closed.markedVerified')
                  : reason
              }
            />
            {by?.kind === 'owner' ? (
              <FindingLine lead={t('workflowExecution.findings.closed.byOwner')} />
            ) : null}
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
  const whoseTurn = turn
    ? t(
        repeats?.idle
          ? `workflowExecution.findings.intro.repeats.${repeats.idle}`
          : `workflowExecution.findings.intro.turn.${turn.key}`,
        {
          step: turn.step,
          actor: turn.actorId === undefined ? undefined : person(turn.actorId),
        },
      )
    : (holdReason ?? t(`workflowExecution.findings.intro.${scope}`));
  const intro = repeats
    ? `${whoseTurn} ${t(`workflowExecution.findings.intro.repeats.${repeats.key}`, { count: repeats.count })}`
    : whoseTurn;

  return (
    <div ref={rootRef} className="grid min-w-0 gap-3 p-4" data-findings-view="">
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
              <FindingLine lead={t('workflowExecution.findings.state.pendingRaised')} />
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
    </div>
  );
}
