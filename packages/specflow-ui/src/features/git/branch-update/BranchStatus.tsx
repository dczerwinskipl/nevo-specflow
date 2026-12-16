import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  CheckboxField,
  Collapsible,
  Icon,
  IconButton,
  InlineNote,
  Spinner,
  Typography,
} from '@nevo/ui';
import type {
  BranchUpdateBlocker,
  BranchUpdateOperation,
  ContinueReadiness,
} from '@nevo/specflow-contracts/specs';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { DisclosureToggle, TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import type { BranchUpdateAbortReport, BranchCommit } from './api';
import { FullPath, PathList } from './paths';

type ConflictKind = BranchUpdateOperation['conflicts'][number]['kind'];

/**
 * A conflicted file as the screen shows it, in the Engine's own readiness terms (`resolution`):
 * `open` (markers left), `resolved`, `choice-required` (a binary, delete/modify or rename conflict
 * as Git left it: no marker can show it resolved) and `accepted` (kept as Git left it).
 */
export interface ConflictFile {
  readonly path: string;
  readonly kind: ConflictKind;
  readonly state: ContinueReadiness['conflicts'][number]['resolution'];
  /** The working file exists: keeping it as Git left it keeps the file, else its deletion. */
  readonly present: boolean;
  /** The path one side renamed it from, when Git names a single source. */
  readonly from?: string | undefined;
}

/** The agent resolving, as named and linked. */
export interface ResolverView {
  /** "Claude Code · Opus 4.7", from the agent recorded when its Turn ran. */
  readonly agent: string | undefined;
  readonly sessionId: string;
  readonly sessionTitle: string;
}

/** The merge in progress and the owner's part in it. */
export interface MergeView {
  readonly operationId: string;
  readonly conflicts: readonly ConflictFile[];
  readonly readiness: ContinueReadiness | undefined;
  /**
   * `conflicts`: nothing resolved yet and no agent chosen; `resolving`: an agent's Turn holds the
   * checkout; `review`: the owner checks and concludes.
   */
  readonly mode: 'conflicts' | 'resolving' | 'review';
  readonly resolver?: ResolverView | undefined;
  /** Stop agent sent and not confirmed yet, or not confirmed in time. */
  readonly stop?: 'stopping' | 'failed' | undefined;
  /** The owner stopped the agent in this screen. */
  readonly stoppedByOwner?: boolean;
  /** The agent's Turn ended without completing (a usage limit, its process ended): why. */
  readonly agentStopped?: string | undefined;
  /** Resolve locally chosen. */
  readonly local: boolean;
  readonly included: ReadonlySet<string>;
  /** Conflicts the owner keeps as Git left them. */
  readonly accepted: ReadonlySet<string>;
  readonly reviewed: boolean;
  /** The readiness shown is the one before the owner's last choice, still being read again. */
  readonly rechecking?: boolean;
  /** Abort is waiting for its request. */
  readonly busy?: boolean;
}

/** What the Branch status section shows, beyond the ahead/behind counts. */
export type BranchStatusView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'up-to-date' }
  | {
      readonly kind: 'behind';
      readonly bothSides: number;
      readonly blockers: readonly BranchUpdateBlocker[];
      /** Advanced is offered only when the start-point rule applies (design 1.1). */
      readonly startPoint: boolean;
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'not-configured' | 'missing-ref';
      readonly candidates?: readonly string[];
    }
  | { readonly kind: 'working' }
  | ({ readonly kind: 'merge' } & MergeView)
  | {
      readonly kind: 'recovery';
      readonly operationId: string;
      readonly checking: boolean;
      /** Git shows the merge concluded or aborted with plain Git: Check again records it. */
      readonly observed?: 'concluded-outside' | 'aborted-outside' | undefined;
      /** The last Check again found the same: what to do is said, not only the button again. */
      readonly stillUnresolved?: boolean;
    };

/** How the last update ended in this screen: merged, or the facts Abort verified. */
export type BranchUpdateEnded =
  | { readonly kind: 'completed' }
  | { readonly kind: 'aborted'; readonly report: BranchUpdateAbortReport };

/** What the section's actions do; each names the update it acts on. */
export interface BranchStatusActions {
  readonly onUpdate: () => void;
  readonly onStartPoint: () => void;
  readonly onLoadIncoming: () => void;
  readonly incoming: readonly BranchCommit[] | undefined;
  readonly onResolveWithAgent: () => void;
  readonly onResolveLocally: () => void;
  readonly onContinue: () => void;
  readonly onAbort: () => void;
  readonly onStopAgent: () => void;
  readonly onStopAndAbort: () => void;
  readonly onCheckAgain: () => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onViewChanges: () => void;
  readonly onOpenDocuments: () => void;
  readonly onInclude: (path: string, included: boolean) => void;
  readonly onAccept: (path: string, accepted: boolean) => void;
  readonly onReviewed: (reviewed: boolean) => void;
}

/** Resolved, or kept as Git left it: nothing left for the owner to do on the file. */
const settled = (file: ConflictFile): boolean =>
  file.state === 'resolved' || file.state === 'accepted';

/** Up to this many conflicts the file list starts open; a longer one starts closed. */
const LIST_OPEN = 10;

function KindBadge({ kind }: { readonly kind: ConflictKind }) {
  const { t } = useTranslation();
  const label =
    kind === 'binary'
      ? t('git.branchUpdate.kindBinary')
      : kind === 'delete-modify'
        ? t('git.branchUpdate.kindDeleteModify')
        : kind === 'rename'
          ? t('git.branchUpdate.kindRename')
          : t('git.branchUpdate.kindContent');

  return (
    <Badge size="compact" tone="neutral">
      {label}
    </Badge>
  );
}

/**
 * The conflict set C, pinned at `conflicts`, under its status and actions: closed when long, so
 * hundreds of files never push the actions away; scrolls inside when open.
 */
function ConflictFiles({ conflicts }: { readonly conflicts: readonly ConflictFile[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(conflicts.length <= LIST_OPEN);

  return (
    <div className="grid gap-2" data-branch-update-files="">
      <div>
        <DisclosureToggle expanded={open} onClick={() => setOpen((current) => !current)}>
          {t('git.branchUpdate.conflictFiles', { count: conflicts.length })}
        </DisclosureToggle>
      </div>
      {open ? (
        <ul
          className={`grid gap-1 text-body-sm ${conflicts.length > LIST_OPEN ? 'max-h-80 overflow-y-auto pr-1' : ''}`}
          data-branch-update-conflicts=""
        >
          {conflicts.map((file) => (
            <li key={file.path} className="flex min-w-0 items-center gap-2">
              <div className="grid min-w-0 flex-1">
                <FullPath path={file.path} />
                {file.from ? (
                  // Wrapped, never cut: on touch there is no tooltip to read the rest.
                  <span className="text-content-muted [overflow-wrap:anywhere]">
                    {t('git.branchUpdate.renamedFrom', { path: file.from })}
                  </span>
                ) : null}
              </div>
              <KindBadge kind={file.kind} />
              <Icon
                name={settled(file) ? 'circle-check' : 'circle-alert'}
                size="sm"
                decorative={false}
                className={settled(file) ? 'text-status-success' : 'text-status-attention'}
                aria-label={
                  file.state === 'resolved'
                    ? t('git.branchUpdate.fileResolved')
                    : file.state === 'accepted'
                      ? t('git.branchUpdate.fileKept')
                      : file.state === 'open'
                        ? t('git.branchUpdate.fileMarked')
                        : t('git.branchUpdate.fileChoose')
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The headline is its own status: N merge conflicts while none is resolved, "X of N unresolved"
 * part-way, "N conflicts resolved" when every file is. A file no marker can check (binary,
 * delete/modify, rename) is not counted resolved: Continue takes its working-tree version. Git
 * reporting conflicts without leaving one (rerere) says so instead.
 */
function ConflictHeadline({ conflicts }: { readonly conflicts: readonly ConflictFile[] }) {
  const { t } = useTranslation();
  const open = conflicts.filter((file) => !settled(file)).length;
  const done = open === 0;
  const text =
    conflicts.length === 0
      ? t('git.branchUpdate.rerereTitle')
      : done
        ? t('git.branchUpdate.conflictsResolved', { count: conflicts.length })
        : open === conflicts.length
          ? t('git.branchUpdate.conflicts', { count: conflicts.length })
          : t('git.branchUpdate.conflictsUnresolved', { count: open, total: conflicts.length });

  return (
    <p
      className={`flex items-center gap-2 font-medium ${done && conflicts.length > 0 ? 'text-status-success' : 'text-status-attention'}`}
      data-branch-update-headline=""
    >
      <Icon name={done && conflicts.length > 0 ? 'circle-check' : 'triangle-alert'} size="sm" />
      {text}
    </p>
  );
}

type ResolverStatus = 'working' | 'stopping' | 'stopped' | 'finished' | 'unknown';

/** Who resolves: the agent, its Session (a link) and its live state. */
function ResolverLine({
  resolver,
  status,
  onOpenSession,
}: {
  readonly resolver: ResolverView;
  readonly status: ResolverStatus;
  readonly onOpenSession: (sessionId: string) => void;
}) {
  const { t } = useTranslation();
  const busy = status === 'working' || status === 'stopping';

  return (
    // One line of text beside the mark: a long agent or Session name wraps inside it, and each
    // separator stays with the name before it.
    <div className="flex min-w-0 items-start gap-2 text-body-sm" data-branch-update-resolver="">
      <productIcons.agent
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-content-muted"
      />
      <p className="m-0 min-w-0 [overflow-wrap:anywhere]">
        {resolver.agent ? (
          <>
            <span className="text-content-primary">{resolver.agent}</span>
            <span className="text-content-muted"> · </span>
          </>
        ) : null}
        <TextAction onClick={() => onOpenSession(resolver.sessionId)}>
          {t('git.branchUpdate.resolverSession', { title: resolver.sessionTitle })}
        </TextAction>{' '}
        {/* The separator and the status move to the next line together, never the dot alone. */}
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap align-bottom text-content-secondary">
          <span className="text-content-muted">·</span>
          {busy ? <Spinner size="sm" /> : null}
          {status === 'working'
            ? t('git.branchUpdate.resolverWorking')
            : status === 'stopping'
              ? t('git.branchUpdate.resolverStopping')
              : status === 'stopped'
                ? t('git.branchUpdate.resolverStopped')
                : status === 'unknown'
                  ? t('git.branchUpdate.resolverUnknown')
                  : t('git.branchUpdate.resolverFinished')}
        </span>
      </p>
    </div>
  );
}

/** The actions, with the one reason a disabled Continue gives right above them. */
/** The caller may not change the branch (no `spec.update-branch`): actions say so instead. */
const ReadOnly = createContext(false);

function Actions({
  children,
  reason,
}: {
  readonly children: ReactNode;
  readonly reason?: string | undefined;
}) {
  const { t } = useTranslation();
  if (useContext(ReadOnly)) {
    return (
      <p className="text-body-sm text-content-secondary" data-branch-update-read-only="">
        {t('git.branchUpdate.noPermission')}
      </p>
    );
  }

  return (
    <div className="grid gap-2" data-branch-update-actions="">
      {reason ? (
        <p className="text-body-sm text-content-secondary" data-branch-update-reason="">
          {reason}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{children}</div>
    </div>
  );
}

/** The leading action: filled while it can run, neutral when disabled (never a faded blue). */
function Lead({
  enabled,
  children,
  onClick,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <Button variant={enabled ? 'primary' : 'secondary'} disabled={!enabled} onClick={onClick}>
      {children}
    </Button>
  );
}

/** A note with its title line and what it means. */
export function Note({
  tone,
  title,
  children,
}: {
  readonly tone: 'attention' | 'danger' | 'info';
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <InlineNote tone={tone}>
      <span className="grid gap-0.5">
        <span className="font-medium text-content-primary">{title}</span>
        {children ? <span>{children}</span> : null}
      </span>
    </InlineNote>
  );
}

/** A precondition that does not hold: the screen's own words where it has them, else the Engine's. */
function BlockerLines({
  blockers,
  actions,
}: {
  readonly blockers: readonly BranchUpdateBlocker[];
  readonly actions: BranchStatusActions;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-1.5" data-branch-update-blockers="">
      {blockers.map((blocker, index) => (
        <InlineNote key={`${blocker.kind}-${String(index)}`} tone="attention">
          {blocker.kind === 'uncommitted-changes' ? (
            <>
              {t('git.branchUpdate.blockerUncommitted', { count: blocker.paths?.length ?? 1 })}{' '}
              <TextAction onClick={actions.onViewChanges}>
                {t('git.branchUpdate.openChanges')}
              </TextAction>
            </>
          ) : blocker.kind === 'agent-turn' ? (
            <>
              {t('git.branchUpdate.blockerAgent')}{' '}
              {blocker.holder?.kind === 'external' ? (
                <TextAction
                  onClick={() =>
                    blocker.holder?.kind === 'external'
                      ? actions.onOpenSession(blocker.holder.ownerId)
                      : undefined
                  }
                >
                  {t('git.branchUpdate.openSession')}
                </TextAction>
              ) : null}
            </>
          ) : blocker.kind === 'document-commits-failed' ? (
            <>
              {t('git.branchUpdate.blockerDocumentsFailed', { count: blocker.count ?? 1 })}{' '}
              <TextAction onClick={actions.onOpenDocuments}>
                {t('git.branchUpdate.openDocuments')}
              </TextAction>
            </>
          ) : blocker.kind === 'git-operation-in-progress' ? (
            t('git.branchUpdate.blockerGitOperation')
          ) : (
            <span className="grid gap-0.5">
              <span className="font-medium text-content-primary">{blocker.summary}</span>
              <span>{blocker.remedy}</span>
            </span>
          )}
        </InlineNote>
      ))}
    </div>
  );
}

function Check({
  tone,
  children,
}: {
  readonly tone: 'passed' | 'failed' | 'pending';
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <li className="flex items-start gap-2">
      <Icon
        name={tone === 'passed' ? 'circle-check' : tone === 'failed' ? 'circle-alert' : 'info'}
        size="sm"
        decorative={false}
        aria-label={
          tone === 'passed'
            ? t('git.branchUpdate.checkPassed')
            : tone === 'failed'
              ? t('git.branchUpdate.checkFailed')
              : t('git.branchUpdate.checkOnContinue')
        }
        className={`mt-0.5 shrink-0 ${
          tone === 'passed'
            ? 'text-status-success'
            : tone === 'failed'
              ? 'text-status-attention'
              : 'text-content-muted'
        }`}
      />
      <div className="grid min-w-0 flex-1 gap-1">{children}</div>
    </li>
  );
}

/** Why Continue waits, in the order the owner fixes it; `undefined` once it can run. */
export function continueReason(t: TFunction, merge: MergeView): string | undefined {
  const readiness = merge.readiness;
  if (readiness === undefined || merge.rechecking === true) {
    return t('git.branchUpdate.checking');
  }

  const open = readiness.markersRemaining.length;
  const choose = readiness.choiceRequired.length;
  const staged = readiness.outsideChanges.filter((change) => change.change === 'staged');
  const outside = readiness.outsideChanges.filter((change) => change.change !== 'staged');

  return readiness.turnRunning
    ? t('git.branchUpdate.continueNeedsAgent')
    : open > 0
      ? t('git.branchUpdate.continueNeedsMarkers', { count: open })
      : choose > 0
        ? t('git.branchUpdate.continueNeedsChoice', { count: choose })
        : staged.length > 0
          ? t('git.branchUpdate.continueNeedsIndex')
          : outside.length > 0
            ? t('git.branchUpdate.continueNeedsOutside')
            : readiness.invalidAccept.length > 0 || readiness.invalidInclude.length > 0
              ? t('git.branchUpdate.continueChoiceStale')
              : !merge.reviewed
                ? t('git.branchUpdate.continueNeedsReview')
                : !readiness.ready
                  ? t('git.branchUpdate.checking')
                  : undefined;
}

/**
 * After resolution (locally or by an agent): what the Engine checks and the owner's review, which
 * the Engine cannot check (design 8.3). Continue needs both, and says what it waits for.
 */
function ReviewChecks({
  merge,
  actions,
}: {
  readonly merge: MergeView;
  readonly actions: BranchStatusActions;
}) {
  const { t } = useTranslation();
  const readiness = merge.readiness;
  // Text files keep markers; binary, delete/modify and rename need a version chosen.
  const markers = merge.conflicts.filter((file) => file.state === 'open');
  const choices = merge.conflicts.filter(
    (file) => file.state === 'choice-required' || file.state === 'accepted',
  );
  const choicesOpen = choices.filter((file) => file.state === 'choice-required');
  const staged = (readiness?.outsideChanges ?? []).filter((change) => change.change === 'staged');
  const outside = [
    ...(readiness?.outsideChanges ?? []).filter((change) => change.change !== 'staged'),
    ...(readiness?.included ?? []),
  ]
    .map((change) => change.path)
    .sort();
  const outsideOpen = outside.filter((path) => !merge.included.has(path));
  const rerere = readiness?.rerereResolved;

  return (
    <>
      <section className="grid gap-2" data-branch-update-checks="">
        <Typography as="h3" variant="label-md" className="text-content-primary">
          {t('git.branchUpdate.checksHeading')}
        </Typography>
        <ul className="grid gap-2 text-body-sm text-content-primary">
          {rerere !== undefined ? (
            <Check tone="pending">
              <span>{t('git.branchUpdate.rerereBody')}</span>
              {rerere.length > 0 ? <PathList paths={rerere} /> : null}
            </Check>
          ) : null}
          {markers.length > 0 ? (
            <Check tone="failed">
              <span>{t('git.branchUpdate.checkMarkersLeft', { count: markers.length })}</span>
              <PathList paths={markers.map((file) => file.path)} />
            </Check>
          ) : (
            <Check tone="passed">{t('git.branchUpdate.checkMarkers')}</Check>
          )}
          {choices.length > 0 ? (
            <Check tone={choicesOpen.length === 0 ? 'passed' : 'failed'}>
              <span>{t('git.branchUpdate.checkChoose', { count: choices.length })}</span>
              {choicesOpen.length > 0 ? (
                <span className="text-content-secondary">
                  {t('git.branchUpdate.checkChooseHint')}
                </span>
              ) : null}
              <ul className="grid gap-1.5 pt-1" data-branch-update-choices="">
                {choices.map((file) => (
                  <li key={file.path} className="grid min-w-0 gap-0.5">
                    <FullPath path={file.path} />
                    <CheckboxField
                      label={
                        file.present
                          ? t('git.branchUpdate.keepVersion')
                          : t('git.branchUpdate.keepDeletion')
                      }
                      aria-label={t('git.branchUpdate.keepAria', { path: file.path })}
                      // Accepted at an earlier Continue that was refused after staging: it stays
                      // accepted while the file is unchanged, so it is not the owner's to untick.
                      checked={merge.accepted.has(file.path) || file.state === 'accepted'}
                      disabled={file.state === 'accepted' && !merge.accepted.has(file.path)}
                      onCheckedChange={(next) => actions.onAccept(file.path, next === true)}
                    />
                  </li>
                ))}
              </ul>
            </Check>
          ) : null}
          {merge.conflicts.length > 0 ? (
            <Check tone="pending">{t('git.branchUpdate.checkUnmergedStaged')}</Check>
          ) : null}
          {staged.length > 0 ? (
            <Check tone="failed">
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              <span className="text-content-secondary">
                {t('git.branchUpdate.indexChangedWhy')}
              </span>
              <PathList paths={staged.map((change) => change.path)} />
            </Check>
          ) : null}
          {outside.length > 0 ? (
            <Check tone={outsideOpen.length === 0 ? 'passed' : 'failed'}>
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              {outsideOpen.length > 0 ? (
                <span className="text-content-secondary">{t('git.branchUpdate.outsideHint')}</span>
              ) : null}
              <ul className="grid gap-1.5 pt-1" data-branch-update-outside="">
                {outside.map((path) => (
                  <li key={path}>
                    <CheckboxField
                      label={<FullPath path={path} />}
                      aria-label={t('git.branchUpdate.includeFile', { path })}
                      checked={merge.included.has(path)}
                      onCheckedChange={(next) => actions.onInclude(path, next === true)}
                    />
                  </li>
                ))}
              </ul>
            </Check>
          ) : null}
        </ul>
      </section>
      <section className="grid gap-2" data-branch-update-review="">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <Typography as="h3" variant="label-md" className="text-content-primary">
            {t('git.branchUpdate.reviewHeading')}
          </Typography>
          <TextAction className="text-body-sm" onClick={actions.onViewChanges}>
            {t('git.repository.viewChanges')}
          </TextAction>
        </div>
        <p className="text-body-sm text-content-secondary">{t('git.branchUpdate.reviewHint')}</p>
        <CheckboxField
          label={t('git.branchUpdate.reviewConfirm')}
          checked={merge.reviewed}
          onCheckedChange={(next) => actions.onReviewed(next === true)}
        />
      </section>
    </>
  );
}

/**
 * A merge in progress, in one order whatever its state: headline, what happened, who resolves,
 * the actions (with the reason a disabled Continue gives), then the conflicted files.
 */
function MergeInProgress({
  merge,
  actions,
}: {
  readonly merge: MergeView;
  readonly actions: BranchStatusActions;
}) {
  const { t } = useTranslation();
  const open = merge.conflicts.filter((file) => file.state === 'open').length;
  const abort = (
    <Button variant="destructive" disabled={merge.busy === true} onClick={actions.onAbort}>
      {t('git.branchUpdate.abort')}
    </Button>
  );
  const resolveWithAgent = (lead: boolean) => (
    <Button
      variant={lead ? 'primary' : 'secondary'}
      leadingIcon={productIcons.agent}
      disabled={merge.busy === true}
      onClick={actions.onResolveWithAgent}
    >
      {t('git.branchUpdate.resolveWithAgent')}
    </Button>
  );
  const reason = continueReason(t, merge);
  let body: ReactNode;

  if (merge.mode === 'conflicts') {
    body = merge.local ? (
      <>
        <p className="text-body-sm text-content-secondary" data-branch-update-local="">
          {t('git.branchUpdate.localHint')}
        </p>
        <Actions reason={t('git.branchUpdate.continueNeedsMarkers', { count: open })}>
          <Lead enabled={false} onClick={actions.onContinue}>
            {t('git.branchUpdate.continue')}
          </Lead>
          {resolveWithAgent(false)}
          {abort}
        </Actions>
      </>
    ) : (
      <Actions>
        {resolveWithAgent(true)}
        <Button variant="secondary" onClick={actions.onResolveLocally}>
          {t('git.branchUpdate.resolveLocally')}
        </Button>
        {abort}
      </Actions>
    );
  } else if (merge.mode === 'resolving') {
    const stopping = merge.stop === 'stopping';
    body = (
      <>
        {merge.stop === 'failed' ? (
          <Note tone="danger" title={t('git.branchUpdate.stopFailed')}>
            {t('git.branchUpdate.stopFailedBody')}
          </Note>
        ) : null}
        {merge.resolver ? (
          <ResolverLine
            resolver={merge.resolver}
            status={stopping ? 'stopping' : merge.stop === 'failed' ? 'unknown' : 'working'}
            onOpenSession={actions.onOpenSession}
          />
        ) : null}
        {merge.stop === 'failed' ? (
          <Actions>
            <Button variant="secondary" onClick={actions.onStopAgent}>
              {t('git.branchUpdate.stopAgain')}
            </Button>
            {merge.resolver ? (
              <Button
                variant="secondary"
                onClick={() => actions.onOpenSession(merge.resolver!.sessionId)}
              >
                {t('git.branchUpdate.openSession')}
              </Button>
            ) : null}
          </Actions>
        ) : (
          <Actions
            reason={
              stopping
                ? t('git.branchUpdate.stoppingReason')
                : `${t('git.branchUpdate.continueNeedsAgent')} ${t('git.branchUpdate.onlyYou')}`
            }
          >
            <Button variant="secondary" disabled={stopping} onClick={actions.onStopAgent}>
              {t('git.branchUpdate.stopAgent')}
            </Button>
            <Button
              variant={stopping ? 'secondary' : 'destructive'}
              disabled={stopping}
              onClick={actions.onStopAndAbort}
            >
              {t('git.branchUpdate.stopAndAbort')}
            </Button>
          </Actions>
        )}
      </>
    );
  } else {
    body = (
      <>
        {merge.stoppedByOwner ? (
          <Note tone="info" title={t('git.branchUpdate.agentStoppedByYou')}>
            {t('git.branchUpdate.mergeKept')}
          </Note>
        ) : merge.agentStopped ? (
          <Note tone="attention" title={t('git.branchUpdate.agentStopped')}>
            {merge.agentStopped} {t('git.branchUpdate.mergeKept')}
          </Note>
        ) : null}
        {merge.resolver ? (
          <ResolverLine
            resolver={merge.resolver}
            status={merge.stoppedByOwner || merge.agentStopped ? 'stopped' : 'finished'}
            onOpenSession={actions.onOpenSession}
          />
        ) : null}
        <ReviewChecks merge={merge} actions={actions} />
        <Actions reason={reason}>
          <Lead enabled={reason === undefined && merge.busy !== true} onClick={actions.onContinue}>
            {t('git.branchUpdate.continue')}
          </Lead>
          {resolveWithAgent(false)}
          {abort}
        </Actions>
      </>
    );
  }

  return (
    <>
      <ConflictHeadline conflicts={merge.conflicts} />
      {body}
      {merge.conflicts.length > 0 ? <ConflictFiles conflicts={merge.conflicts} /> : null}
    </>
  );
}

function Refused({
  view,
  integration,
}: {
  readonly view: Extract<BranchStatusView, { kind: 'refused' }>;
  readonly integration: string;
}) {
  const { t } = useTranslation();
  const [title, fix, details] =
    view.reason === 'not-configured'
      ? [
          t('git.branchUpdate.notConfigured'),
          t('git.branchUpdate.notConfiguredFix'),
          view.candidates && view.candidates.length > 0
            ? t('git.branchUpdate.candidates', { branches: view.candidates.join(', ') })
            : undefined,
        ]
      : [
          t('git.branchUpdate.missingRef', { integration }),
          t('git.branchUpdate.missingRefFix'),
          undefined,
        ];

  return (
    <div className="grid gap-2" data-branch-status="refused" data-branch-update-refused="">
      <Note tone="attention" title={title}>
        {fix}
      </Note>
      {details ? (
        <div className="pl-6">
          <Collapsible density="inline" className="text-body-sm text-content-secondary">
            <Collapsible.Trigger>{t('git.branchUpdate.details')}</Collapsible.Trigger>
            <Collapsible.Content>
              <p>{details}</p>
            </Collapsible.Content>
          </Collapsible>
        </div>
      ) : null}
    </div>
  );
}

function Counts({ ahead, behind }: { readonly ahead: number; readonly behind: number }) {
  const { t } = useTranslation();

  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-content-secondary">
      <span className="flex items-center gap-1.5">
        <ArrowUp aria-hidden="true" className="size-4 text-content-muted" />
        <span className="text-title-sm font-medium text-content-primary">{ahead}</span>
        {t('git.branchUpdate.aheadWord')}
      </span>
      <span className="flex items-center gap-1.5">
        <ArrowDown aria-hidden="true" className="size-4 text-content-muted" />
        <span className="text-title-sm font-medium text-content-primary">{behind}</span>
        {t('git.branchUpdate.behindWord')}
      </span>
    </p>
  );
}

/** Behind: what is incoming and Advanced, each its own disclosure. */
function BehindDetails({
  view,
  integration,
  actions,
}: {
  readonly view: Extract<BranchStatusView, { kind: 'behind' }>;
  readonly integration: string;
  readonly actions: BranchStatusActions;
}) {
  const readOnly = useContext(ReadOnly);
  const { t } = useTranslation();
  const [incoming, setIncoming] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const blocked = view.blockers.length > 0;

  return (
    <>
      {blocked ? <BlockerLines blockers={view.blockers} actions={actions} /> : null}
      <div className="grid gap-1.5">
        <div>
          <DisclosureToggle
            expanded={incoming}
            onClick={() => {
              if (!incoming) {
                actions.onLoadIncoming();
              }

              setIncoming((open) => !open);
            }}
          >
            {t('git.branchUpdate.viewIncoming')}
          </DisclosureToggle>
        </div>
        {incoming ? (
          actions.incoming === undefined ? (
            <Spinner size="sm" />
          ) : (
            <ul
              className="grid gap-0.5 text-body-sm text-content-secondary"
              data-branch-update-incoming=""
            >
              {actions.incoming.map((commit) => (
                <li key={commit.sha} className="flex min-w-0 gap-2">
                  <span className="shrink-0 font-mono text-content-muted">{commit.shortSha}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{commit.subject}</span>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </div>
      {view.startPoint && !readOnly ? (
        <div className="grid gap-1.5" data-branch-update-advanced="">
          <div>
            <DisclosureToggle expanded={advanced} onClick={() => setAdvanced((open) => !open)}>
              {t('git.branchUpdate.advanced')}
            </DisclosureToggle>
          </div>
          {advanced ? (
            <div className="grid gap-2 text-body-sm text-content-secondary">
              <p>{t('git.branchUpdate.startPointHint', { integration })}</p>
              <div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={blocked}
                  onClick={actions.onStartPoint}
                >
                  {t('git.branchUpdate.startPointAction')}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** What Abort verified, and the files it left (never deleted): only what the Engine checked. */
function Aborted({ report }: { readonly report: BranchUpdateAbortReport }) {
  const { t } = useTranslation();
  const sha = report.operation.head.slice(0, 7);
  const restored = report.headRestored && report.mergeStateCleared;

  return (
    <div className="grid gap-2" data-branch-update-aborted="">
      <Note tone={restored ? 'info' : 'attention'} title={t('git.branchUpdate.aborted')}>
        {restored
          ? t('git.branchUpdate.abortedRestored', { sha })
          : t('git.branchUpdate.abortedNotVerified', { sha })}
      </Note>
      {report.untrackedLeft.length > 0 ? (
        <div className="grid gap-1 text-body-sm text-content-secondary">
          <span>
            {t('git.branchUpdate.abortedUntracked', { count: report.untrackedLeft.length })}
          </span>
          <PathList paths={report.untrackedLeft} />
        </div>
      ) : null}
      {report.modifiedLeft.length > 0 ? (
        <div className="grid gap-1 text-body-sm text-content-secondary">
          <span>
            {t('git.branchUpdate.abortedModified', { count: report.modifiedLeft.length })}
          </span>
          <PathList paths={report.modifiedLeft} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * How the last update ended, above the branch's status as read again: dismissible, so the section
 * goes on with Update branch when the branch is still behind.
 */
export function EndedNote({
  ended,
  integration,
  onDismiss,
}: {
  readonly ended: BranchUpdateEnded;
  readonly integration: string;
  readonly onDismiss: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex min-w-0 items-start gap-2" data-branch-update-ended={ended.kind}>
      <div className="grid min-w-0 flex-1 gap-1">
        {ended.kind === 'completed' ? (
          <>
            <p className="flex items-center gap-2 font-medium text-content-primary">
              <Icon name="circle-check" size="sm" className="text-status-success" />
              {t('git.branchUpdate.completed', { integration })}
            </p>
            <p className="text-body-sm text-content-secondary">{t('git.branchUpdate.pushHint')}</p>
          </>
        ) : (
          <Aborted report={ended.report} />
        )}
      </div>
      <IconButton
        icon="close"
        size="sm"
        variant="ghost"
        aria-label={t('git.branchUpdate.dismiss')}
        onClick={onDismiss}
      />
    </div>
  );
}

/**
 * The Branch status section's body (owner concept 2026-12-16, accepted): ahead and behind with
 * Update branch beside them and what they are compared with; while an update is open or has just
 * ended, the update itself follows in the same section, never as a second one.
 */
export function BranchStatus({
  view,
  counts,
  integration,
  actions,
  readOnly = false,
}: {
  readonly view: BranchStatusView;
  /** Ahead and behind, when a preview read them; absent while an update opened elsewhere runs. */
  readonly counts: { readonly ahead: number; readonly behind: number } | undefined;
  readonly integration: string;
  readonly actions: BranchStatusActions;
  /** Without `spec.update-branch`: the status is shown, every action is replaced by why. */
  readonly readOnly?: boolean;
}) {
  return (
    <ReadOnly.Provider value={readOnly}>
      <BranchStatusBody view={view} counts={counts} integration={integration} actions={actions} />
    </ReadOnly.Provider>
  );
}

function BranchStatusBody({
  view,
  counts,
  integration,
  actions,
}: {
  readonly view: BranchStatusView;
  readonly counts: { readonly ahead: number; readonly behind: number } | undefined;
  readonly integration: string;
  readonly actions: BranchStatusActions;
}) {
  const { t } = useTranslation();
  const readOnly = useContext(ReadOnly);
  if (view.kind === 'loading') {
    return (
      <div className="flex items-center gap-2 text-body-sm text-content-secondary">
        <Spinner size="sm" />
        {t('git.branchUpdate.checking')}
      </div>
    );
  }

  if (view.kind === 'refused') {
    return <Refused view={view} integration={integration} />;
  }

  const blocked = view.kind === 'behind' && view.blockers.length > 0;
  const merging = view.kind === 'merge' || view.kind === 'recovery' || view.kind === 'working';
  const line =
    view.kind === 'behind'
      ? `${t('git.branchUpdate.comparedLocalShort', { integration })} · ${t('git.branchUpdate.bothSides', { count: view.bothSides })}`
      : merging
        ? t('git.branchUpdate.merging', { integration })
        : view.kind === 'up-to-date'
          ? `${t('git.branchUpdate.upToDate', { integration })} · ${t('git.branchUpdate.comparedLocalShort', { integration })}`
          : t('git.branchUpdate.comparedLocalShort', { integration });

  return (
    <div className="grid gap-3" data-branch-status={view.kind}>
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {counts ? <Counts ahead={counts.ahead} behind={counts.behind} /> : <span />}
          {view.kind === 'behind' && !readOnly ? (
            <Button
              variant={blocked ? 'secondary' : 'primary'}
              disabled={blocked}
              onClick={actions.onUpdate}
            >
              {t('git.branchUpdate.update')}
            </Button>
          ) : null}
        </div>
        <p className="text-body-sm text-content-secondary">{line}</p>
      </div>
      {readOnly && view.kind === 'behind' ? (
        <p className="text-body-sm text-content-secondary" data-branch-update-read-only="">
          {t('git.branchUpdate.noPermission')}
        </p>
      ) : null}
      {view.kind === 'behind' ? (
        <BehindDetails view={view} integration={integration} actions={actions} />
      ) : null}
      {view.kind === 'working' ? (
        <p className="flex items-center gap-2 text-body-sm text-content-secondary">
          <Spinner size="sm" />
          {t('git.branchUpdate.updating')}
        </p>
      ) : null}
      {view.kind === 'recovery' ? (
        view.observed ? (
          <>
            <Note
              tone="info"
              title={
                view.observed === 'concluded-outside'
                  ? t('git.branchUpdate.concludedOutsideTitle')
                  : t('git.branchUpdate.abortedOutsideTitle')
              }
            >
              {view.observed === 'concluded-outside'
                ? t('git.branchUpdate.concludedOutsideBody')
                : t('git.branchUpdate.abortedOutsideBody')}
            </Note>
            <Actions>
              <Button onClick={actions.onCheckAgain} disabled={view.checking}>
                {t('git.branchUpdate.checkAgain')}
              </Button>
            </Actions>
          </>
        ) : (
          <>
            <Note tone="attention" title={t('git.branchUpdate.recoveryTitle')}>
              {t('git.branchUpdate.recoveryBody')}
            </Note>
            {view.stillUnresolved && !view.checking ? (
              <p className="text-body-sm text-content-primary" role="status">
                {t('git.branchUpdate.recoveryStill')}
              </p>
            ) : null}
            <Actions reason={t('git.branchUpdate.recoveryAbortReason')}>
              <Button onClick={actions.onCheckAgain} disabled={view.checking}>
                {t('git.branchUpdate.checkAgain')}
              </Button>
              {/* Enabled only once Check again confirms the merge is this update's own (8.2). */}
              <Button variant="secondary" disabled>
                {t('git.branchUpdate.abort')}
              </Button>
            </Actions>
          </>
        )
      ) : null}
      {view.kind === 'merge' ? <MergeInProgress merge={view} actions={actions} /> : null}
    </div>
  );
}
