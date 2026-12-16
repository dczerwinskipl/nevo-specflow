import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  CheckboxField,
  Collapsible,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Icon,
  InlineNote,
  Spinner,
  Timeline,
  Typography,
  type TimelineTone,
} from '@nevo/ui';
import { ArrowDown, ArrowUp, GitMerge, User, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DisclosureToggle, TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { AgentPicker, SessionProviderIcon } from '../../sessions';
import { historyDay, PathLine, pathParts } from '../../tasks';

/*
 * TEMPORARY MOCK (#264): the branch update in the Repository screen, from static props only. No
 * Runtime read, no mutation. The implementation replaces this module and its stories.
 */

export type ConflictKind = 'content' | 'binary' | 'delete-modify' | 'rename';

export interface ConflictFile {
  readonly path: string;
  readonly kind: ConflictKind;
  /** A rename's previous path. */
  readonly from?: string;
  /** No markers left (text) or the chosen side exists (binary, delete/modify, rename). */
  readonly resolved: boolean;
}

export interface Resolver {
  /** Provider and model, recorded when the Turn ran. */
  readonly agent: string;
  readonly session: string;
}

export type Blocker =
  | { readonly kind: 'uncommitted'; readonly count: number }
  | { readonly kind: 'agent-running' }
  | { readonly kind: 'closing' }
  | { readonly kind: 'git-operation' };

export interface Commit {
  readonly sha: string;
  readonly subject: string;
}

/** What the Branch status section shows, beyond the ahead/behind counts. */
export type BranchUpdateMockState =
  | { readonly kind: 'up-to-date' }
  | {
      readonly kind: 'behind';
      readonly bothSides: number;
      readonly commits: readonly Commit[];
      readonly blockers: readonly Blocker[];
      /** Advanced is offered only when the start-point rule applies (design 1.1). */
      readonly startPoint?: boolean;
      /** Story only: Advanced open. */
      readonly advancedOpen?: boolean;
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'not-configured' | 'missing-ref';
      readonly candidates?: readonly string[];
    }
  | {
      readonly kind: 'conflicts';
      readonly conflicts: readonly ConflictFile[];
      /** Resolve locally chosen: the owner edits in the IDE, then Continue. */
      readonly local?: boolean;
    }
  | {
      readonly kind: 'resolving';
      readonly conflicts: readonly ConflictFile[];
      readonly resolver: Resolver;
      /** Stop agent sent and not confirmed yet, or it could not be confirmed. */
      readonly stop?: 'stopping' | 'failed';
    }
  | {
      readonly kind: 'agent-stopped';
      readonly conflicts: readonly ConflictFile[];
      readonly resolver: Resolver;
      /** Stopped by the owner, or on its own. */
      readonly cause: 'owner' | 'crashed' | 'limit';
      readonly resetsAt?: string;
    }
  | {
      readonly kind: 'review';
      readonly conflicts: readonly ConflictFile[];
      readonly resolver?: Resolver;
      readonly outside: readonly string[];
      readonly included?: readonly string[];
      readonly reviewed?: boolean;
      /** Non-conflict index entries staged or unstaged outside SpecFlow (`index-changed`). */
      readonly indexChanged?: readonly string[];
    }
  | { readonly kind: 'recovery' }
  | { readonly kind: 'completed' }
  | { readonly kind: 'aborted'; readonly sha: string };

/** Up to this many conflicts the file list starts open; a longer one starts closed. */
const LIST_OPEN = 10;

/** Paths as the app shows them elsewhere (`PathLine`): the file name, its folder muted. */
function PathList({ paths }: { readonly paths: readonly string[] }) {
  return (
    <ul className="grid min-w-0 gap-0.5 text-body-sm">
      {paths.map((path) => (
        <PathLine key={path} path={path} directory={undefined} />
      ))}
    </ul>
  );
}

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
                <ul className="min-w-0">
                  <PathLine path={file.path} directory={undefined} />
                </ul>
                {file.from ? (
                  <span className="truncate text-content-muted" title={file.from}>
                    {t('git.branchUpdate.renamedFrom', {
                      path: pathParts(file.from, undefined).name,
                    })}
                  </span>
                ) : null}
              </div>
              <KindBadge kind={file.kind} />
              <Icon
                name={file.resolved ? 'circle-check' : 'circle-alert'}
                size="sm"
                decorative={false}
                className={file.resolved ? 'text-status-success' : 'text-status-attention'}
                aria-label={
                  file.resolved
                    ? t('git.branchUpdate.fileResolved')
                    : t('git.branchUpdate.fileMarked')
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
 * part-way, "N conflicts resolved" when every file is.
 */
function ConflictHeadline({ conflicts }: { readonly conflicts: readonly ConflictFile[] }) {
  const { t } = useTranslation();
  const open = conflicts.filter((file) => !file.resolved).length;
  const done = open === 0;
  const text = done
    ? t('git.branchUpdate.conflictsResolved', { count: conflicts.length })
    : open === conflicts.length
      ? t('git.branchUpdate.conflicts', { count: conflicts.length })
      : t('git.branchUpdate.conflictsUnresolved', { count: open, total: conflicts.length });

  return (
    <p
      className={`flex items-center gap-2 font-medium ${done ? 'text-status-success' : 'text-status-attention'}`}
      data-branch-update-headline=""
    >
      <Icon name={done ? 'circle-check' : 'triangle-alert'} size="sm" />
      {text}
    </p>
  );
}

type ResolverStatus = 'working' | 'stopping' | 'stopped' | 'finished' | 'unknown';

/** Who resolves: the agent, its Session (a link) and its live state. */
function ResolverLine({
  resolver,
  status,
}: {
  readonly resolver: Resolver;
  readonly status: ResolverStatus;
}) {
  const { t } = useTranslation();
  const busy = status === 'working' || status === 'stopping';

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-body-sm"
      data-branch-update-resolver=""
    >
      <productIcons.agent aria-hidden="true" className="size-4 shrink-0 text-content-muted" />
      <span className="text-content-primary">{resolver.agent}</span>
      <span className="text-content-muted">·</span>
      <TextAction>{t('git.branchUpdate.resolverSession', { title: resolver.session })}</TextAction>
      <span className="text-content-muted">·</span>
      <span className="flex items-center gap-1.5 text-content-secondary">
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
    </div>
  );
}

/** The actions, with the one reason a disabled Continue gives right above them. */
function Actions({
  children,
  reason,
}: {
  readonly children: ReactNode;
  readonly reason?: string | undefined;
}) {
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
function Lead({ enabled, children }: { readonly enabled: boolean; readonly children: ReactNode }) {
  return (
    <Button variant={enabled ? 'primary' : 'secondary'} disabled={!enabled}>
      {children}
    </Button>
  );
}

function BlockerLines({ blockers }: { readonly blockers: readonly Blocker[] }) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-1.5" data-branch-update-blockers="">
      {blockers.map((blocker) => (
        <InlineNote key={blocker.kind} tone="attention">
          {blocker.kind === 'uncommitted' ? (
            <>
              {t('git.branchUpdate.blockerUncommitted', { count: blocker.count })}{' '}
              <TextAction>{t('git.branchUpdate.openChanges')}</TextAction>
            </>
          ) : blocker.kind === 'agent-running' ? (
            <>
              {t('git.branchUpdate.blockerAgent')}{' '}
              <TextAction>{t('git.branchUpdate.openSession')}</TextAction>
            </>
          ) : blocker.kind === 'closing' ? (
            t('git.branchUpdate.blockerClosing')
          ) : (
            t('git.branchUpdate.blockerGitOperation')
          )}
        </InlineNote>
      ))}
    </div>
  );
}

/** A note with its title line and what it means. */
function Note({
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

/**
 * After resolution (locally or by an agent): what the Engine checks and the owner's review, which
 * the Engine cannot check (design 8.3). Continue needs both, and says what it waits for.
 */
function ReviewChecks({
  state,
  onReason,
}: {
  readonly state: Extract<BranchUpdateMockState, { kind: 'review' }>;
  readonly onReason: (reason: string | undefined) => ReactNode;
}) {
  const { t } = useTranslation();
  const [included, setIncluded] = useState<ReadonlySet<string>>(new Set(state.included ?? []));
  const [reviewed, setReviewed] = useState(state.reviewed ?? false);
  // Text files keep markers; binary, delete/modify and rename need a side chosen.
  const markers = state.conflicts.filter((file) => !file.resolved && file.kind === 'content');
  const unmerged = state.conflicts.filter((file) => !file.resolved && file.kind !== 'content');
  const open = markers.length + unmerged.length;
  const outsideOpen = state.outside.filter((path) => !included.has(path));
  const indexChanged = state.indexChanged ?? [];
  const reason =
    open > 0
      ? t('git.branchUpdate.continueNeedsMarkers', { count: open })
      : indexChanged.length > 0
        ? t('git.branchUpdate.continueNeedsIndex')
        : outsideOpen.length > 0
          ? t('git.branchUpdate.continueNeedsOutside')
          : !reviewed
            ? t('git.branchUpdate.continueNeedsReview')
            : undefined;

  return (
    <>
      <section className="grid gap-2" data-branch-update-checks="">
        <Typography as="h3" variant="label-md" className="text-content-primary">
          {t('git.branchUpdate.checksHeading')}
        </Typography>
        <ul className="grid gap-2 text-body-sm text-content-primary">
          {markers.length > 0 ? (
            <Check tone="failed">
              <span>{t('git.branchUpdate.checkMarkersLeft', { count: markers.length })}</span>
              <PathList paths={markers.map((file) => file.path)} />
            </Check>
          ) : (
            <Check tone="passed">{t('git.branchUpdate.checkMarkers')}</Check>
          )}
          {unmerged.length > 0 ? (
            <Check tone="failed">
              <span>{t('git.branchUpdate.checkUnmergedLeft', { count: unmerged.length })}</span>
              <PathList paths={unmerged.map((file) => file.path)} />
            </Check>
          ) : (
            <Check tone="pending">{t('git.branchUpdate.checkUnmergedStaged')}</Check>
          )}
          {indexChanged.length > 0 ? (
            <Check tone="failed">
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              <span className="text-content-secondary">
                {t('git.branchUpdate.indexChangedWhy')}
              </span>
              <PathList paths={indexChanged} />
            </Check>
          ) : null}
          {state.outside.length > 0 ? (
            <Check tone={outsideOpen.length === 0 ? 'passed' : 'failed'}>
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              {outsideOpen.length > 0 ? (
                <span className="text-content-secondary">{t('git.branchUpdate.outsideHint')}</span>
              ) : null}
              <ul className="grid gap-1.5 pt-1" data-branch-update-outside="">
                {state.outside.map((path) => {
                  const { name, folder } = pathParts(path, undefined);

                  return (
                    <li key={path}>
                      <CheckboxField
                        label={
                          <span className="flex min-w-0 gap-2" title={path}>
                            <span className="shrink-0">{name}</span>
                            {folder ? (
                              <span className="min-w-0 truncate text-content-muted">{folder}</span>
                            ) : null}
                          </span>
                        }
                        aria-label={t('git.branchUpdate.includeFile', { path })}
                        checked={included.has(path)}
                        onCheckedChange={(next) =>
                          setIncluded((current) => {
                            const copy = new Set(current);
                            if (next === true) {
                              copy.add(path);
                            } else {
                              copy.delete(path);
                            }

                            return copy;
                          })
                        }
                      />
                    </li>
                  );
                })}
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
          <TextAction className="text-body-sm">{t('git.repository.viewChanges')}</TextAction>
        </div>
        <p className="text-body-sm text-content-secondary">{t('git.branchUpdate.reviewHint')}</p>
        <CheckboxField
          label={t('git.branchUpdate.reviewConfirm')}
          checked={reviewed}
          onCheckedChange={(next) => setReviewed(next === true)}
        />
      </section>
      {onReason(reason)}
    </>
  );
}

/**
 * A merge in progress, in one order whatever its state: headline, what happened, who resolves,
 * the actions (with the reason a disabled Continue gives), then the conflicted files.
 */
function MergeInProgress({ state }: { readonly state: BranchUpdateMockState }) {
  const { t } = useTranslation();
  const [local, setLocal] = useState(state.kind === 'conflicts' && state.local === true);
  if (
    state.kind !== 'conflicts' &&
    state.kind !== 'resolving' &&
    state.kind !== 'agent-stopped' &&
    state.kind !== 'review'
  ) {
    return null;
  }

  const open = state.conflicts.filter((file) => !file.resolved).length;
  const abort = <Button variant="destructive">{t('git.branchUpdate.abort')}</Button>;
  const resolveWithAgent = (lead: boolean) => (
    <Button variant={lead ? 'primary' : 'secondary'} leadingIcon={productIcons.agent}>
      {t('git.branchUpdate.resolveWithAgent')}
    </Button>
  );
  let body: ReactNode;

  if (state.kind === 'conflicts') {
    body = local ? (
      <>
        <p className="text-body-sm text-content-secondary" data-branch-update-local="">
          {t('git.branchUpdate.localHint')}
        </p>
        <Actions reason={t('git.branchUpdate.continueNeedsMarkers', { count: open })}>
          <Lead enabled={false}>{t('git.branchUpdate.continue')}</Lead>
          {resolveWithAgent(false)}
          {abort}
        </Actions>
      </>
    ) : (
      <Actions>
        {resolveWithAgent(true)}
        <Button variant="secondary" onClick={() => setLocal(true)}>
          {t('git.branchUpdate.resolveLocally')}
        </Button>
        {abort}
      </Actions>
    );
  } else if (state.kind === 'resolving') {
    const stopping = state.stop === 'stopping';
    body = (
      <>
        {state.stop === 'failed' ? (
          <Note tone="danger" title={t('git.branchUpdate.stopFailed')}>
            {t('git.branchUpdate.stopFailedBody')}
          </Note>
        ) : null}
        <ResolverLine
          resolver={state.resolver}
          status={stopping ? 'stopping' : state.stop === 'failed' ? 'unknown' : 'working'}
        />
        {state.stop === 'failed' ? (
          <Actions>
            <Button variant="secondary">{t('git.branchUpdate.stopAgain')}</Button>
            <Button variant="secondary">{t('git.branchUpdate.openSession')}</Button>
          </Actions>
        ) : (
          <Actions
            reason={
              stopping
                ? t('git.branchUpdate.stoppingReason')
                : `${t('git.branchUpdate.continueNeedsAgent')} ${t('git.branchUpdate.onlyYou')}`
            }
          >
            <Button variant="secondary" disabled={stopping}>
              {t('git.branchUpdate.stopAgent')}
            </Button>
            <Button variant={stopping ? 'secondary' : 'destructive'} disabled={stopping}>
              {t('git.branchUpdate.stopAndAbort')}
            </Button>
          </Actions>
        )}
      </>
    );
  } else if (state.kind === 'agent-stopped') {
    body = (
      <>
        <Note
          tone={state.cause === 'owner' ? 'info' : 'attention'}
          title={
            state.cause === 'owner'
              ? t('git.branchUpdate.agentStoppedByYou')
              : state.cause === 'limit'
                ? t('git.branchUpdate.agentLimit', { time: state.resetsAt ?? '' })
                : t('git.branchUpdate.agentCrashed')
          }
        >
          {t('git.branchUpdate.mergeKept')}
        </Note>
        <ResolverLine resolver={state.resolver} status="stopped" />
        <Actions
          reason={
            open > 0 ? t('git.branchUpdate.continueNeedsMarkers', { count: open }) : undefined
          }
        >
          <Lead enabled={open === 0}>{t('git.branchUpdate.continue')}</Lead>
          {resolveWithAgent(false)}
          <Button variant="secondary">{t('git.branchUpdate.resolveLocally')}</Button>
          {abort}
        </Actions>
      </>
    );
  } else {
    body = (
      <>
        {state.resolver ? <ResolverLine resolver={state.resolver} status="finished" /> : null}
        <ReviewChecks
          state={state}
          onReason={(reason) => (
            <Actions reason={reason}>
              <Lead enabled={reason === undefined}>{t('git.branchUpdate.continue')}</Lead>
              {resolveWithAgent(false)}
              {abort}
            </Actions>
          )}
        />
      </>
    );
  }

  return (
    <>
      <ConflictHeadline conflicts={state.conflicts} />
      {body}
      <ConflictFiles conflicts={state.conflicts} />
    </>
  );
}

function Refused({
  state,
  integration,
}: {
  readonly state: Extract<BranchUpdateMockState, { kind: 'refused' }>;
  readonly integration: string;
}) {
  const { t } = useTranslation();
  const [title, fix, details] =
    state.reason === 'not-configured'
      ? [
          t('git.branchUpdate.notConfigured'),
          t('git.branchUpdate.notConfiguredFix'),
          state.candidates
            ? t('git.branchUpdate.candidates', { branches: state.candidates.join(', ') })
            : undefined,
        ]
      : [
          t('git.branchUpdate.missingRef', { integration }),
          t('git.branchUpdate.missingRefFix'),
          undefined,
        ];

  return (
    <div className="grid gap-2" data-branch-update-refused="">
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
  state,
  integration,
}: {
  readonly state: Extract<BranchUpdateMockState, { kind: 'behind' }>;
  readonly integration: string;
}) {
  const { t } = useTranslation();
  const [incoming, setIncoming] = useState(false);
  const [advanced, setAdvanced] = useState(state.advancedOpen ?? false);
  const blocked = state.blockers.length > 0;

  return (
    <>
      {blocked ? <BlockerLines blockers={state.blockers} /> : null}
      <div className="grid gap-1.5">
        <div>
          <DisclosureToggle expanded={incoming} onClick={() => setIncoming((open) => !open)}>
            {t('git.branchUpdate.viewIncoming')}
          </DisclosureToggle>
        </div>
        {incoming ? (
          <ul className="grid gap-0.5 text-body-sm text-content-secondary">
            {state.commits.map((commit) => (
              <li key={commit.sha} className="flex min-w-0 gap-2">
                <span className="shrink-0 font-mono text-content-muted">{commit.sha}</span>
                <span className="min-w-0 truncate">{commit.subject}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {state.startPoint ? (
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
                <Button size="sm" variant="secondary" disabled={blocked}>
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

/**
 * The Branch status section's body (owner concept 2026-12-16, accepted): ahead and behind with
 * Update branch beside them and what they are compared with; while an update is open or has just
 * ended, the update itself follows in the same section, never as a second one.
 */
export function BranchStatus({
  state,
  ahead,
  behind,
  integration,
}: {
  readonly state: BranchUpdateMockState;
  readonly ahead: number;
  readonly behind: number;
  readonly integration: string;
}) {
  const { t } = useTranslation();
  if (state.kind === 'refused') {
    return <Refused state={state} integration={integration} />;
  }

  const blocked = state.kind === 'behind' && state.blockers.length > 0;
  const merging =
    state.kind === 'conflicts' ||
    state.kind === 'resolving' ||
    state.kind === 'agent-stopped' ||
    state.kind === 'review' ||
    state.kind === 'recovery';
  const line =
    state.kind === 'behind'
      ? `${t('git.branchUpdate.comparedLocalShort', { integration })} · ${t('git.branchUpdate.bothSides', { count: state.bothSides })}`
      : merging
        ? t('git.branchUpdate.merging', { integration })
        : state.kind === 'up-to-date'
          ? `${t('git.branchUpdate.upToDate', { integration })} · ${t('git.branchUpdate.comparedLocalShort', { integration })}`
          : t('git.branchUpdate.comparedLocalShort', { integration });

  return (
    <div className="grid gap-3" data-branch-status={state.kind}>
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Counts ahead={ahead} behind={behind} />
          {state.kind === 'behind' ? (
            <Button variant={blocked ? 'secondary' : 'primary'} disabled={blocked}>
              {t('git.branchUpdate.update')}
            </Button>
          ) : null}
        </div>
        <p className="text-body-sm text-content-secondary">{line}</p>
      </div>
      {state.kind === 'behind' ? <BehindDetails state={state} integration={integration} /> : null}
      {state.kind === 'recovery' ? (
        <>
          <Note tone="attention" title={t('git.branchUpdate.recoveryTitle')}>
            {t('git.branchUpdate.recoveryBody')}
          </Note>
          <Actions>
            <Button>{t('git.branchUpdate.checkAgain')}</Button>
            <Button variant="destructive">{t('git.branchUpdate.abort')}</Button>
          </Actions>
        </>
      ) : null}
      <MergeInProgress state={state} />
      {state.kind === 'completed' ? (
        <>
          <p className="flex items-center gap-2 font-medium text-content-primary">
            <Icon name="circle-check" size="sm" className="text-status-success" />
            {t('git.branchUpdate.completed', { integration })}
          </p>
          <p className="text-body-sm text-content-secondary">{t('git.branchUpdate.pushHint')}</p>
        </>
      ) : null}
      {state.kind === 'aborted' ? (
        <Note tone="info" title={t('git.branchUpdate.aborted')}>
          {t('git.branchUpdate.abortedBody', { sha: state.sha })}
        </Note>
      ) : null}
    </div>
  );
}

/** Stop agent & abort's confirmation (owner decision C). */
export function StopAndAbortDialog() {
  const { t } = useTranslation();

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('git.branchUpdate.stopAndAbortTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('git.branchUpdate.stopAndAbortBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{t('common.cancel')}</Button>
          </AlertDialogCancel>
          <Button variant="destructive">{t('git.branchUpdate.stopAndAbortConfirm')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Abort…'s confirmation, once no agent works. */
export function AbortDialog() {
  const { t } = useTranslation();

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('git.branchUpdate.abortTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('git.branchUpdate.abortBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{t('common.cancel')}</Button>
          </AlertDialogCancel>
          <Button variant="destructive">{t('git.branchUpdate.abortConfirm')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Resolve with agent: the same agent picker as a new Session, then Start. */
export function ResolveWithAgentDialog({
  count,
  catalogue,
}: {
  readonly count: number;
  readonly catalogue: ComponentProps<typeof AgentPicker>['catalogue'];
}) {
  const { t } = useTranslation();
  const legend = useId();
  const [providerId, setProviderId] = useState('claude');

  return (
    <Dialog open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('git.branchUpdate.resolveWithAgent')}</DialogTitle>
          <DialogDescription>
            {t('git.branchUpdate.resolveDialogBody', { count })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="@container grid gap-1.5">
          <span id={legend} className="text-label-md text-content-primary">
            {t('git.branchUpdate.agentLegend')}
          </span>
          <AgentPicker
            catalogue={catalogue}
            providerId={providerId}
            labelledBy={legend}
            onSelect={setProviderId}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary">{t('common.cancel')}</Button>
          <Button leadingIcon={productIcons.agent}>{t('git.branchUpdate.startAgent')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface PreviewConsequences {
  readonly behind: number;
  readonly bothSides: number;
  /** Stashes whose Restore the update would break (Q4). */
  readonly stashes?: readonly { readonly name: string; readonly paths: readonly string[] }[];
  /** Primary checkout: `.nevo/` changes and the runs that stop (Q5). */
  readonly projectHome?: { readonly paths: readonly string[]; readonly runs: readonly string[] };
  /** Other Specifications in the same checkout (S14). */
  readonly otherSpecs?: readonly string[];
}

/** The warnings an update carries, the same in Update branch and Update from start point. */
function ConsequenceNotes({
  consequences,
  integration,
}: {
  readonly consequences: PreviewConsequences;
  readonly integration: string;
}) {
  const { t } = useTranslation();
  const { stashes, projectHome, otherSpecs } = consequences;

  return (
    <>
      {otherSpecs && otherSpecs.length > 0 ? (
        <InlineNote tone="info">
          {t('git.branchUpdate.otherSpecs', { titles: otherSpecs.join(', ') })}
        </InlineNote>
      ) : null}
      {stashes && stashes.length > 0 ? (
        <div className="grid gap-1" data-branch-update-stash-warning="">
          <InlineNote tone="attention" icon="archive">
            <span className="grid gap-0.5">
              <span className="font-medium text-content-primary">
                {t('git.branchUpdate.stashWarning', { count: stashes.length })}
              </span>
              <span>{t('git.branchUpdate.stashWarningBody', { integration })}</span>
            </span>
          </InlineNote>
          <div className="pl-6">
            <Collapsible density="inline" className="text-content-secondary">
              <Collapsible.Trigger>{t('git.branchUpdate.viewStashes')}</Collapsible.Trigger>
              <Collapsible.Content>
                <div className="grid gap-2">
                  {stashes.map((stash) => (
                    <div key={stash.name} className="grid gap-0.5">
                      <span className="text-content-primary">{stash.name}</span>
                      <PathList paths={stash.paths} />
                    </div>
                  ))}
                </div>
              </Collapsible.Content>
            </Collapsible>
          </div>
        </div>
      ) : null}
      {projectHome ? (
        <div className="grid gap-1" data-branch-update-project-home="">
          <Note
            tone="attention"
            title={t('git.branchUpdate.projectHomeWarning', { count: projectHome.paths.length })}
          >
            {projectHome.runs.length > 0
              ? t('git.branchUpdate.runsStop', { count: projectHome.runs.length })
              : null}
          </Note>
          <div className="pl-6">
            <Collapsible density="inline" className="text-content-secondary">
              <Collapsible.Trigger>{t('git.branchUpdate.viewDetails')}</Collapsible.Trigger>
              <Collapsible.Content>
                <div className="grid gap-2">
                  <div className="grid gap-0.5">
                    <Typography as="p" variant="label-sm">
                      {t('git.branchUpdate.filesHeading')}
                    </Typography>
                    <PathList paths={projectHome.paths} />
                  </div>
                  {projectHome.runs.length > 0 ? (
                    <div className="grid gap-0.5">
                      <Typography as="p" variant="label-sm">
                        {t('git.branchUpdate.runsHeading')}
                      </Typography>
                      <ul className="grid gap-0.5">
                        {projectHome.runs.map((run) => (
                          <li key={run}>{run}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              </Collapsible.Content>
            </Collapsible>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Update branch's confirmation: what merges into what, and its consequences. */
export function BranchUpdatePreviewDialog({
  integration,
  branch,
  consequences,
  pending = false,
  stale = false,
}: {
  readonly integration: string;
  readonly branch: string;
  readonly consequences: PreviewConsequences;
  readonly pending?: boolean;
  /** The branch or the integration branch moved since this preview was read. */
  readonly stale?: boolean;
}) {
  const { t } = useTranslation();
  const blocked = pending || stale;

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('git.branchUpdate.previewTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('git.branchUpdate.previewDescription', { integration, branch })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3 text-body-sm">
          {stale ? (
            <InlineNote tone="attention" data-branch-update-stale="">
              <span className="flex flex-wrap items-center gap-x-2">
                <span className="font-medium text-content-primary">
                  {t('git.branchUpdate.previewStale')}
                </span>
                <TextAction>{t('git.branchUpdate.refresh')}</TextAction>
              </span>
            </InlineNote>
          ) : null}
          <p className="text-content-secondary">
            {t('git.branchUpdate.newCommits', { count: consequences.behind, integration })} ·{' '}
            {t('git.branchUpdate.bothSides', { count: consequences.bothSides })}
          </p>
          <InlineNote tone="info" icon={productIcons.commit}>
            <span className="grid gap-0.5">
              <span className="font-medium text-content-primary">
                {t('git.branchUpdate.previewCommit')}
              </span>
              <span>{t('git.branchUpdate.previewConflicts')}</span>
            </span>
          </InlineNote>
          <ConsequenceNotes consequences={consequences} integration={integration} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary" disabled={pending}>
              {t('common.cancel')}
            </Button>
          </AlertDialogCancel>
          <Button
            variant={blocked ? 'secondary' : 'primary'}
            disabled={blocked}
            aria-busy={pending}
          >
            {pending ? t('git.branchUpdate.updating') : t('git.branchUpdate.update')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** One of F's files whose integration-branch version wins: the lines of F's own work it drops. */
export interface SkippedFile {
  readonly path: string;
  /** 0: the file is the same in the integration branch, nothing of it is lost. */
  readonly dropped: number;
}

/** The two figures the start point exists for: files changed on both sides, either way. */
function BothSidesFigures({
  normal,
  startPoint,
}: {
  readonly normal: number;
  readonly startPoint: number;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-1.5" data-branch-update-figures="">
      <span className="text-content-secondary">{t('git.branchUpdate.figuresHeading')}</span>
      <dl className="m-0 grid grid-cols-2 gap-4">
        {(
          [
            [t('git.branchUpdate.figureNormal'), normal],
            [t('git.branchUpdate.figureStartPoint'), startPoint],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="grid gap-0.5">
            <dd className="m-0">
              <Typography as="span" variant="title-lg" className="text-content-primary">
                {value}
              </Typography>
            </dd>
            <dt className="text-content-muted">{label}</dt>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The advanced Update from start point (design 8.2): the two figures it is for, what may be lost,
 * file by file with its diff, the same warnings as Update branch, the owner's explicit assertion
 * and a destructive confirm. Never presented as a detected squash.
 */
export function StartPointDialog({
  integration,
  branch,
  commit,
  startedFrom,
  files,
  bothSides,
  consequences,
  consented: initiallyConsented = false,
  detailsOpen = false,
}: {
  readonly integration: string;
  readonly branch: string;
  /** F, short. */
  readonly commit: string;
  readonly startedFrom: string;
  /** F's files whose integration-branch version wins. */
  readonly files: readonly SkippedFile[];
  readonly bothSides: { readonly normal: number; readonly startPoint: number };
  readonly consequences?: PreviewConsequences;
  readonly consented?: boolean;
  /** Story only: View files open. */
  readonly detailsOpen?: boolean;
}) {
  const { t } = useTranslation();
  const [consented, setConsented] = useState(initiallyConsented);
  const lost = files.filter((file) => file.dropped > 0).length;

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('git.branchUpdate.startPointTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('git.branchUpdate.startPointDescription', { integration, branch, commit })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3 text-body-sm">
          <BothSidesFigures normal={bothSides.normal} startPoint={bothSides.startPoint} />
          <div className="grid gap-1" data-branch-update-skipped="">
            <Note
              tone={lost > 0 ? 'danger' : 'info'}
              title={
                lost > 0
                  ? t('git.branchUpdate.workLost', { count: lost })
                  : t('git.branchUpdate.startPointSkips', {
                      count: files.length,
                      integration,
                      commit,
                    })
              }
            >
              {lost > 0
                ? `${t('git.branchUpdate.startPointSkips', { count: files.length, integration, commit })} ${t('git.branchUpdate.startPointSkipsBody', { integration })}`
                : t('git.branchUpdate.startPointSame', { integration })}
            </Note>
            <div className="pl-6">
              <Collapsible
                density="inline"
                className="text-content-secondary"
                defaultExpanded={detailsOpen}
              >
                <Collapsible.Trigger>
                  {t('git.branchUpdate.viewFiles', { count: files.length })}
                </Collapsible.Trigger>
                <Collapsible.Content>
                  <div className="grid gap-2">
                    <ul className="grid gap-1" data-branch-update-skipped-files="">
                      {files.map((file) => (
                        <li key={file.path} className="grid min-w-0 gap-0.5">
                          <ul className="min-w-0">
                            <PathLine path={file.path} directory={undefined} />
                          </ul>
                          <span className="flex flex-wrap items-center gap-x-2">
                            <span
                              className={
                                file.dropped > 0 ? 'text-status-danger' : 'text-content-muted'
                              }
                            >
                              {file.dropped > 0
                                ? t('git.branchUpdate.fileDiffers', { count: file.dropped })
                                : t('git.branchUpdate.fileSame', { integration })}
                            </span>
                            {file.dropped > 0 ? (
                              <TextAction>{t('git.branchUpdate.viewDiff')}</TextAction>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p>{t('git.branchUpdate.startedFrom', { startedFrom, commit })}</p>
                  </div>
                </Collapsible.Content>
              </Collapsible>
            </div>
          </div>
          {consequences ? (
            <ConsequenceNotes consequences={consequences} integration={integration} />
          ) : null}
          <CheckboxField
            label={t('git.branchUpdate.consent', { commit, integration })}
            checked={consented}
            onCheckedChange={(next) => setConsented(next === true)}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{t('common.cancel')}</Button>
          </AlertDialogCancel>
          <Button variant={consented ? 'destructive' : 'secondary'} disabled={!consented}>
            {t('git.branchUpdate.startPointConfirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A commit on the branch, as `main..HEAD` lists it, with what its SpecFlow trailers say. */
export interface BranchCommit {
  readonly sha: string;
  readonly subject: string;
  readonly author: string;
  /** ISO date-time. */
  readonly at: string;
  /** Agent attempt, owner, SpecFlow record (Create/Finish), or an Update from the integration branch. */
  readonly kind: 'agent' | 'owner' | 'record' | 'update';
  /**
   * Trailers of an agent attempt: its Task and the agent that did the work. Never the author: the
   * Git author (often the owner) and the agent are separate facts.
   */
  readonly task?: string;
  readonly agent?: { readonly provider: string; readonly title: string };
}

const COMMIT_MARK: Record<
  BranchCommit['kind'],
  { readonly icon: LucideIcon; readonly tone: TimelineTone }
> = {
  agent: { icon: productIcons.agent, tone: 'info' },
  owner: { icon: User, tone: 'neutral' },
  record: { icon: productIcons.specification.item, tone: 'success' },
  update: { icon: GitMerge, tone: 'info' },
};

/** The newest commits shown before Show more. */
const COMMITS_SHOWN = 50;

/**
 * The branch's own commits (`main..HEAD`), newest first, grouped by day like the workflow history:
 * the day as the group's heading, the time of day, author and short SHA on each entry, and an
 * agent attempt's Task and agent as the attempt history names them. Read-only.
 */
export function CommitHistory({
  commits,
  integration,
  now = new Date(),
}: {
  readonly commits: readonly BranchCommit[];
  readonly integration: string;
  readonly now?: Date;
}) {
  const { t, i18n } = useTranslation();
  const shown = commits.slice(0, COMMITS_SHOWN);
  const time = new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' });
  const days: { key: string; day: Date; commits: BranchCommit[] }[] = [];
  for (const commit of shown) {
    const at = new Date(commit.at);
    const key = at.toDateString();
    const last = days.at(-1);
    if (last?.key === key) {
      last.commits.push(commit);
    } else {
      days.push({ key, day: at, commits: [commit] });
    }
  }

  return (
    <div className="grid min-w-0 gap-3" data-branch-commits="">
      {days.map((group) => (
        <div key={group.key} className="grid min-w-0 gap-2">
          <Typography
            as="p"
            variant="label-sm"
            className="uppercase tracking-wide text-content-muted"
          >
            {historyDay(t, group.day, i18n.language, now)}
          </Typography>
          <Timeline size="md">
            {group.commits.map((commit) => {
              const mark = COMMIT_MARK[commit.kind];

              return (
                <Timeline.Item key={commit.sha}>
                  <Timeline.Marker icon={mark.icon} tone={mark.tone} />
                  <Timeline.Content
                    title={
                      <span className="[overflow-wrap:anywhere]">
                        {commit.kind === 'update'
                          ? t('git.history.updateFrom', { integration })
                          : commit.subject}
                      </span>
                    }
                  >
                    <div className="grid min-w-0 gap-1" data-branch-commit={commit.kind}>
                      <Typography as="p" variant="body-sm" className="text-content-muted">
                        {time.format(new Date(commit.at))} · {commit.author} ·{' '}
                        <span className="font-mono">{commit.sha}</span>
                      </Typography>
                      {commit.kind === 'update' ? (
                        <Typography
                          as="p"
                          variant="body-sm"
                          className="text-content-muted [overflow-wrap:anywhere]"
                        >
                          {commit.subject}
                        </Typography>
                      ) : null}
                      {commit.agent ? (
                        <div className="flex min-w-0 items-center gap-2 text-body-sm">
                          <SessionProviderIcon providerId={commit.agent.provider} />
                          <span className="min-w-0 truncate text-content-secondary">
                            {t('git.history.byAgent', { agent: commit.agent.title })}
                          </span>
                        </div>
                      ) : null}
                      {commit.task ? (
                        <Typography as="p" variant="body-sm" className="text-content-secondary">
                          {t('git.history.task', { task: commit.task })}
                        </Typography>
                      ) : null}
                    </div>
                  </Timeline.Content>
                </Timeline.Item>
              );
            })}
          </Timeline>
        </div>
      ))}
      {commits.length > COMMITS_SHOWN ? (
        <div>
          <Button variant="secondary" size="sm">
            {t('git.history.showMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
