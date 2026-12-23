import { useId, useRef, useState, type ReactNode } from 'react';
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
import { OperationalGroupHeader } from '../../../../shared/operational-list';
import type { WorkflowSubjectRef } from '../api';
import type { PostAction } from '../commitResult';
import { CommitResultNote } from '../CommitResultNote';
import { personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { FindingDecisionDialog, type FindingDecisionKind } from './FindingDecisionDialog';
import { FindingLine, FindingStanding, FindingText } from './FindingStanding';
import {
  attemptIn,
  decisionHoldOf,
  findingGroupsOf,
  findingsTurnOf,
  pendingChangeOf,
} from './findingsModel';

/** The closed findings, read only while the screen is open. */
export type ClosedFindings =
  | { readonly kind: 'loading'; readonly fetching: boolean }
  | { readonly kind: 'failed'; readonly retry: () => void }
  | { readonly kind: 'ready'; readonly findings: readonly Finding[] };

/** One finding: the problem, where it stands, and last its id and place. */
function FindingItem({
  text,
  meta,
  menu,
  children,
}: {
  readonly text: string;
  readonly meta: string;
  readonly menu?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li
      className="flex min-w-0 items-start gap-2 border-t border-divider py-3 pl-2 first:border-t-0"
      data-finding=""
    >
      <div className="grid min-w-0 flex-1 gap-1">
        <FindingText source={text} />
        {children}
        <Typography
          as="p"
          variant="body-sm"
          className="text-content-muted [overflow-wrap:anywhere]"
        >
          {meta}
        </Typography>
      </div>
      {menu}
    </li>
  );
}

/** What the owner may do with an open finding; unavailable, the menu says why and what to do. */
function FindingMenu({
  id,
  holdReason,
  onDecide,
}: {
  readonly id: string;
  readonly holdReason: string | undefined;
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
  initiallyOpen = true,
  children,
}: {
  readonly group: 'open' | 'blocking' | 'minor' | 'pending' | 'closed';
  readonly count: number;
  readonly initiallyOpen?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(initiallyOpen);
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
        onToggle={() => setExpanded((open) => !open)}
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
 * The findings of one run: what they are and whose turn it is, then those that must be solved,
 * those that can stay open, the ones a result waiting for confirmation raises, and the closed ones.
 */
export function FindingsView({
  subject,
  projection,
  history,
  closed,
}: {
  readonly subject: WorkflowSubjectRef;
  readonly projection: WorkflowActionProjection;
  /** Names who answered and the steps; a history that cannot be read leaves both neutral. */
  readonly history: WorkflowHistory | undefined;
  readonly closed: ClosedFindings;
}) {
  const { t } = useTranslation();
  const viewer = useViewer();
  const introRef = useRef<HTMLParagraphElement>(null);
  const [deciding, setDeciding] = useState<{
    readonly finding: Finding;
    readonly kind: FindingDecisionKind;
  }>();
  // What the commit of the latest decision left to say, until the next decision.
  const [postActions, setPostActions] = useState<readonly PostAction[]>([]);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const findings = projection.findings;
  if (!findings) {
    return null;
  }

  const scope = subject.taskId === undefined ? 'specification' : 'task';
  const where = t(`workflowExecution.findings.where.${scope}`);
  const person = (actorId: string) => personLabel(t, actorId, viewer);
  const turn = findingsTurnOf(
    projection,
    (actorId) => person(actorId) === t('workflowExecution.actor.you'),
  );
  const hold = decisionHoldOf(projection);
  const holdReason = hold ? t(`workflowExecution.findings.hold.${hold}`, { where }) : undefined;
  const groups = findingGroupsOf(findings);
  const openRows = (group: readonly Finding[]) => (
    <Rows>
      {group.map((finding) => {
        const change = pendingChangeOf(findings, finding.id);

        return (
          <FindingItem
            key={finding.id}
            text={finding.text}
            meta={`${finding.id} · ${finding.place}`}
            // An ended run changes no more: the introduction says so, no row offers anything.
            menu={
              hold === 'ended' ? undefined : (
                <FindingMenu
                  id={finding.id}
                  holdReason={holdReason}
                  onDecide={(kind, opener) => {
                    returnFocusRef.current = opener;
                    setPostActions([]);
                    setDeciding({ finding, kind });
                  }}
                />
              )
            }
          >
            <FindingStanding finding={finding} ended={hold === 'ended'} history={history} />
            {change ? (
              <FindingLine
                lead={t(`workflowExecution.findings.pending.${change.change}`)}
                source={change.text}
              />
            ) : null}
          </FindingItem>
        );
      })}
    </Rows>
  );
  const closedBy = (finding: Finding) => {
    const by = finding.closed?.by;
    if (by?.kind !== 'attempt') {
      return t('workflowExecution.findings.closed.byOwner');
    }

    // Until the history names the step, the id of the finding stands alone.
    const step = attemptIn(history, by)?.stepTitle;

    return step
      ? t('workflowExecution.findings.closed.byAttempt', { step, attempt: by.attempt })
      : undefined;
  };

  return (
    <div className="grid min-w-0 gap-3 p-4" data-findings-view="">
      <Typography
        ref={introRef}
        as="p"
        variant="body-sm"
        tabIndex={-1}
        className="text-content-secondary outline-none [overflow-wrap:anywhere]"
        data-findings-intro={turn?.key ?? hold ?? ''}
      >
        {t(`workflowExecution.findings.intro.${scope}`)}
        {turn
          ? ` ${t(`workflowExecution.findings.intro.turn.${turn.key}`, {
              step: turn.step,
              actor: turn.actorId === undefined ? undefined : person(turn.actorId),
              where,
            })}`
          : holdReason
            ? ` ${holdReason}`
            : null}
      </Typography>
      {postActions.length > 0 ? (
        <CommitResultNote
          postActions={postActions}
          done={t('workflowExecution.findings.decision.done')}
        />
      ) : null}
      {hold === 'ended' ? (
        // Nothing can be solved any more, so how serious each one was no longer asks for anything.
        <FindingGroup group="open" count={findings.open.length}>
          {openRows(findings.open)}
        </FindingGroup>
      ) : (
        <>
          <FindingGroup group="blocking" count={groups.blocking.length}>
            {openRows(groups.blocking)}
          </FindingGroup>
          <FindingGroup group="minor" count={groups.minor.length}>
            {openRows(groups.minor)}
          </FindingGroup>
        </>
      )}
      <FindingGroup group="pending" count={groups.pending.length}>
        <Rows>
          {groups.pending.map((finding) => (
            <FindingItem
              key={finding.id}
              text={finding.text}
              meta={`${finding.id} · ${finding.place}`}
            >
              <FindingLine lead={t('workflowExecution.findings.state.pendingRaised')} />
            </FindingItem>
          ))}
        </Rows>
      </FindingGroup>
      {/* Alone on the screen, the closed ones are what it was opened for. */}
      <FindingGroup
        group="closed"
        count={groups.closed}
        initiallyOpen={groups.blocking.length + groups.minor.length + groups.pending.length === 0}
      >
        {closed.kind === 'ready' ? (
          <Rows>
            {closed.findings.map((finding) =>
              finding.state === 'open' ? null : (
                <FindingItem
                  key={finding.id}
                  text={finding.text}
                  meta={[finding.id, closedBy(finding)].filter(Boolean).join(' · ')}
                >
                  <FindingLine
                    lead={t(`workflowExecution.findings.closed.${finding.state}`)}
                    leadClassName={
                      finding.state === 'verified' ? 'text-status-success' : 'text-content-primary'
                    }
                    source={finding.state === 'verified' ? undefined : finding.closed?.reason}
                  />
                </FindingItem>
              ),
            )}
          </Rows>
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
