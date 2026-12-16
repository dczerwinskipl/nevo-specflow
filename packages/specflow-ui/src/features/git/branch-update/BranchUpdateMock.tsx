import { useState, type ReactNode } from 'react';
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
  Card,
  CheckboxField,
  Collapsible,
  Icon,
  InlineNote,
  Spinner,
  Typography,
} from '@nevo/ui';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DisclosureToggle, TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { WorkspaceSection } from '../../../shared/workspace-section';

/*
 * TEMPORARY MOCK (#264): the branch update in the Repository screen, from static props only. No
 * Runtime read, no mutation. The implementation replaces this module and its stories.
 */

export type ConflictKind = 'content' | 'binary' | 'delete-modify' | 'rename';

export interface ConflictFile {
  readonly path: string;
  readonly kind: ConflictKind;
  /** No markers left (text) or the chosen side exists (binary, delete/modify, rename). */
  readonly resolved: boolean;
}

export interface Resolver {
  /** Provider and model, recorded when the Turn ran. */
  readonly agent: string;
  readonly session: string;
  readonly running: boolean;
}

export type Blocker =
  | { readonly kind: 'uncommitted'; readonly count: number }
  | { readonly kind: 'agent-running' }
  | { readonly kind: 'closing' }
  | { readonly kind: 'git-operation' };

export type BranchUpdateMockState =
  | { readonly kind: 'up-to-date'; readonly ahead: number }
  | {
      readonly kind: 'behind';
      readonly ahead: number;
      readonly behind: number;
      readonly bothSides: number;
      readonly commits: readonly { readonly sha: string; readonly subject: string }[];
      readonly blockers: readonly Blocker[];
      /** Offered only when the start-point rule applies (design 1.1); never preselected. */
      readonly startPoint?: 'available' | 'unavailable';
      /** Story only: the Advanced disclosure open, to show what it holds. */
      readonly advancedOpen?: boolean;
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
  | {
      readonly kind: 'agent-stopped';
      readonly conflicts: readonly ConflictFile[];
      readonly resolver: Resolver;
      readonly cause: 'crashed' | 'limit';
      readonly resetsAt?: string;
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'not-configured' | 'missing-ref';
      readonly candidates?: readonly string[];
    }
  | {
      readonly kind: 'completed';
      readonly sha: string;
      readonly subject: string;
      readonly conflicts: number;
      readonly resolver?: Resolver;
    };

const SHOWN = 10;

function PathList({ paths }: { readonly paths: readonly string[] }) {
  const { t } = useTranslation();
  const more = paths.length - Math.min(paths.length, SHOWN);

  return (
    <ul className="grid gap-0.5 font-mono text-body-sm text-content-secondary">
      {paths.slice(0, SHOWN).map((path) => (
        <li key={path} className="break-all">
          {path}
        </li>
      ))}
      {more > 0 ? (
        <li className="font-sans text-content-muted">
          {t('workflowExecution.work.more', { count: more })}
        </li>
      ) : null}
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

/** The conflict set C, pinned at `conflicts`: path, kind, and whether it is resolved yet. */
function ConflictList({ conflicts }: { readonly conflicts: readonly ConflictFile[] }) {
  const { t } = useTranslation();

  return (
    <ul className="grid gap-1.5" data-branch-update-conflicts="">
      {conflicts.map((file) => (
        <li key={file.path} className="flex min-w-0 items-start gap-2 text-body-sm">
          <span className="min-w-0 flex-1 break-all font-mono text-content-primary">
            {file.path}
          </span>
          <KindBadge kind={file.kind} />
          <Icon
            name={file.resolved ? 'circle-check' : 'circle-alert'}
            size="sm"
            decorative={false}
            className={
              file.resolved ? 'mt-0.5 text-status-success' : 'mt-0.5 text-status-attention'
            }
            aria-label={
              file.resolved ? t('git.branchUpdate.fileResolved') : t('git.branchUpdate.fileMarked')
            }
          />
        </li>
      ))}
    </ul>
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

/** Who resolves: the agent, its Session (a link) and its live state. */
function ResolverLine({
  resolver,
  stopped = false,
}: {
  readonly resolver: Resolver;
  readonly stopped?: boolean;
}) {
  const { t } = useTranslation();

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
      {resolver.running ? (
        <span className="flex items-center gap-1.5 text-content-secondary">
          <Spinner size="sm" />
          {t('git.branchUpdate.resolverWorking')}
        </span>
      ) : (
        <span className="text-content-secondary">
          {stopped ? t('git.branchUpdate.resolverStopped') : t('git.branchUpdate.resolverFinished')}
        </span>
      )}
    </div>
  );
}

function Counts({ ahead, behind }: { readonly ahead: number; readonly behind: number }) {
  const { t } = useTranslation();

  return (
    <dl className="m-0 grid grid-cols-2 gap-4">
      {(
        [
          [t('git.branchUpdate.ahead'), ahead],
          [t('git.branchUpdate.behind'), behind],
        ] as const
      ).map(([label, value]) => (
        <div key={label} className="grid gap-1">
          <dt className="text-body-sm text-content-muted">{label}</dt>
          <dd className="m-0">
            <Typography as="span" variant="title-lg" className="text-content-primary">
              {value}
            </Typography>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The divider and the actions under it, as in the owner's sketch. A disabled Continue has its one
 * reason line right above its button, inside the footer.
 */
function Footer({
  children,
  reason,
}: {
  readonly children: ReactNode;
  readonly reason?: string | undefined;
}) {
  return (
    <div className="grid gap-2 border-t border-divider pt-3">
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
  leadingIcon,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
  readonly leadingIcon?: typeof productIcons.agent;
}) {
  return (
    <Button
      variant={enabled ? 'primary' : 'secondary'}
      disabled={!enabled}
      {...(leadingIcon ? { leadingIcon } : {})}
    >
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

/** Update from start point when it cannot apply: one line, the reason on demand. */
function StartPointUnavailable({ integration }: { readonly integration: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <div className="grid gap-1 pt-1" data-branch-update-start-point-unavailable="">
      <p>
        {t('git.branchUpdate.startPointUnavailable')}{' '}
        {t('git.branchUpdate.startPointUnavailableWhy', { integration })}
      </p>
      <DisclosureToggle expanded={open} onClick={() => setOpen((current) => !current)}>
        {t('git.branchUpdate.details')}
      </DisclosureToggle>
      {open ? <p>{t('git.branchUpdate.startPointUnavailableDetails')}</p> : null}
    </div>
  );
}

function Behind({
  state,
  integration,
  onUpdate,
  onStartPoint,
}: {
  readonly state: Extract<BranchUpdateMockState, { kind: 'behind' }>;
  readonly integration: string;
  readonly onUpdate?: () => void;
  readonly onStartPoint?: () => void;
}) {
  const { t } = useTranslation();
  const blocked = state.blockers.length > 0;

  return (
    <>
      <Counts ahead={state.ahead} behind={state.behind} />
      <div className="grid gap-1 text-body-sm text-content-secondary">
        <p>{t('git.branchUpdate.bothSides', { count: state.bothSides })}</p>
        <p className="text-content-muted">{t('git.branchUpdate.comparedLocal', { integration })}</p>
        <Collapsible density="inline">
          <Collapsible.Trigger>
            {t('git.branchUpdate.viewCommits', { count: state.commits.length })}
          </Collapsible.Trigger>
          <Collapsible.Content>
            <ul className="grid gap-0.5">
              {state.commits.map((commit) => (
                <li key={commit.sha} className="flex min-w-0 gap-2">
                  <span className="shrink-0 font-mono text-content-muted">{commit.sha}</span>
                  <span className="min-w-0 truncate">{commit.subject}</span>
                </li>
              ))}
            </ul>
          </Collapsible.Content>
        </Collapsible>
      </div>
      {blocked ? <BlockerLines blockers={state.blockers} /> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-divider pt-3">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-body-sm text-content-secondary">
          <Icon name="download" size="sm" className="shrink-0" />
          {t('git.branchUpdate.available')}
        </span>
        <Button variant={blocked ? 'secondary' : 'primary'} disabled={blocked} onClick={onUpdate}>
          {t('git.branchUpdate.update')}
        </Button>
      </div>
      {state.startPoint ? (
        <Collapsible
          density="inline"
          className="text-body-sm text-content-secondary"
          defaultExpanded={state.advancedOpen ?? false}
          data-branch-update-advanced=""
        >
          <Collapsible.Trigger>{t('git.branchUpdate.advanced')}</Collapsible.Trigger>
          <Collapsible.Content>
            {state.startPoint === 'unavailable' ? (
              <StartPointUnavailable integration={integration} />
            ) : (
              <div className="grid gap-2 pt-1">
                <p>{t('git.branchUpdate.startPointHint', { integration })}</p>
                <div>
                  <Button size="sm" variant="secondary" disabled={blocked} onClick={onStartPoint}>
                    {t('git.branchUpdate.startPointAction')}
                  </Button>
                </div>
              </div>
            )}
          </Collapsible.Content>
        </Collapsible>
      ) : null}
    </>
  );
}

/** Conflicts open: who resolves. Resolve locally turns the card into the local view. */
function Conflicts({
  conflicts,
  local: initiallyLocal = false,
}: {
  readonly conflicts: readonly ConflictFile[];
  readonly local?: boolean;
}) {
  const { t } = useTranslation();
  const [local, setLocal] = useState(initiallyLocal);
  const open = conflicts.filter((file) => !file.resolved).length;

  return (
    <>
      <ConflictHeadline conflicts={conflicts} />
      <ConflictList conflicts={conflicts} />
      {local ? (
        <>
          <p className="text-body-sm text-content-secondary" data-branch-update-local="">
            {t('git.branchUpdate.localHint')}
          </p>
          <Footer reason={t('git.branchUpdate.continueNeedsMarkers', { count: open })}>
            <Lead enabled={false}>{t('git.branchUpdate.continue')}</Lead>
            <Button variant="secondary" leadingIcon={productIcons.agent}>
              {t('git.branchUpdate.resolveWithAgent')}
            </Button>
            <Button variant="destructive">{t('git.branchUpdate.abort')}</Button>
          </Footer>
        </>
      ) : (
        <Footer>
          <Button leadingIcon={productIcons.agent}>{t('git.branchUpdate.resolveWithAgent')}</Button>
          <Button variant="secondary" onClick={() => setLocal(true)}>
            {t('git.branchUpdate.resolveLocally')}
          </Button>
          <Button variant="destructive">{t('git.branchUpdate.abort')}</Button>
        </Footer>
      )}
    </>
  );
}

/**
 * The agent works: one layout whatever is left to resolve (owner decision C): Stop agent, or Stop
 * agent & abort… with its confirmation. Only the owner continues or aborts.
 */
function Resolving({
  state,
}: {
  readonly state: Extract<BranchUpdateMockState, { kind: 'resolving' }>;
}) {
  const { t } = useTranslation();

  return (
    <>
      <ConflictHeadline conflicts={state.conflicts} />
      <ConflictList conflicts={state.conflicts} />
      <ResolverLine resolver={state.resolver} />
      <Footer
        reason={`${t('git.branchUpdate.continueNeedsAgent')} ${t('git.branchUpdate.onlyYou')}`}
      >
        <Button variant="secondary">{t('git.branchUpdate.stopAgent')}</Button>
        <Button variant="destructive">{t('git.branchUpdate.stopAndAbort')}</Button>
      </Footer>
    </>
  );
}

function Check({ ok, children }: { readonly ok: boolean; readonly children: ReactNode }) {
  const { t } = useTranslation();

  return (
    <li className="flex items-start gap-2">
      <Icon
        name={ok ? 'circle-check' : 'circle-alert'}
        size="sm"
        decorative={false}
        aria-label={ok ? t('git.branchUpdate.checkPassed') : t('git.branchUpdate.checkFailed')}
        className={
          ok ? 'mt-0.5 shrink-0 text-status-success' : 'mt-0.5 shrink-0 text-status-attention'
        }
      />
      <div className="grid min-w-0 flex-1 gap-1">{children}</div>
    </li>
  );
}

/**
 * After resolution (locally or by an agent): (a) what the Engine checks, (b) the owner's review,
 * which the Engine cannot check (design 8.3). Continue needs both, and says what it waits for.
 */
function Review({ state }: { readonly state: Extract<BranchUpdateMockState, { kind: 'review' }> }) {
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
      <ConflictHeadline conflicts={state.conflicts} />
      <ConflictList conflicts={state.conflicts} />
      {state.resolver ? <ResolverLine resolver={state.resolver} /> : null}
      <section className="grid gap-2 border-t border-divider pt-3" data-branch-update-checks="">
        <Typography as="h3" variant="label-md" className="text-content-primary">
          {t('git.branchUpdate.checksHeading')}
        </Typography>
        <ul className="grid gap-2 text-body-sm text-content-primary">
          {markers.length > 0 ? (
            <Check ok={false}>
              <span>{t('git.branchUpdate.checkMarkersLeft', { count: markers.length })}</span>
              <PathList paths={markers.map((file) => file.path)} />
            </Check>
          ) : (
            <Check ok>{t('git.branchUpdate.checkMarkers')}</Check>
          )}
          {unmerged.length > 0 ? (
            <Check ok={false}>
              <span>{t('git.branchUpdate.checkUnmergedLeft', { count: unmerged.length })}</span>
              <PathList paths={unmerged.map((file) => file.path)} />
            </Check>
          ) : (
            <Check ok>{t('git.branchUpdate.checkUnmerged')}</Check>
          )}
          {indexChanged.length > 0 ? (
            <Check ok={false}>
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              <span className="text-content-secondary">
                {t('git.branchUpdate.indexChangedWhy')}
              </span>
              <ul className="grid gap-1.5 pt-1" data-branch-update-index-changed="">
                {indexChanged.map((path) => (
                  <li key={path} className="break-all font-mono">
                    {path}
                  </li>
                ))}
              </ul>
            </Check>
          ) : null}
          {state.outside.length > 0 ? (
            <Check ok={outsideOpen.length === 0}>
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              {outsideOpen.length > 0 ? (
                <span className="text-content-secondary">{t('git.branchUpdate.outsideHint')}</span>
              ) : null}
              <ul className="grid gap-1.5 pt-1" data-branch-update-outside="">
                {state.outside.map((path) => (
                  <li key={path}>
                    <CheckboxField
                      label={<span className="break-all font-mono">{path}</span>}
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
                ))}
              </ul>
            </Check>
          ) : null}
        </ul>
      </section>
      <section className="grid gap-2 border-t border-divider pt-3" data-branch-update-review="">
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
      <Footer reason={reason}>
        <Lead enabled={reason === undefined}>{t('git.branchUpdate.continue')}</Lead>
        <Button variant="secondary" leadingIcon={productIcons.agent}>
          {t('git.branchUpdate.resolveWithAgent')}
        </Button>
        <Button variant="destructive">{t('git.branchUpdate.abort')}</Button>
      </Footer>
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
      <InlineNote tone="attention">
        <span className="grid gap-0.5">
          <span className="font-medium text-content-primary">{title}</span>
          <span>{fix}</span>
        </span>
      </InlineNote>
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

/**
 * The branch update block that leads the Repository screen (#264 mock). One card: the integration
 * branch and its counts while nothing runs ("Integration branch"), the merge in progress or just
 * finished ("Branch update"), as in the owner's sketches.
 */
export function BranchUpdateCard({
  state,
  integration,
  onUpdate,
  onStartPoint,
  flat = false,
}: {
  readonly state: BranchUpdateMockState;
  readonly integration: string;
  readonly onUpdate?: () => void;
  readonly onStartPoint?: () => void;
  /** The flat section of the Repository panel (owner concept 2026-12-16) instead of a card. */
  readonly flat?: boolean;
}) {
  const { t } = useTranslation();
  const idle = state.kind === 'up-to-date' || state.kind === 'behind' || state.kind === 'refused';
  const Wrapper = flat ? 'section' : Card;

  return (
    <Wrapper
      aria-labelledby="branch-update-heading"
      {...(flat ? { className: 'grid gap-3' } : { role: 'region' })}
      data-branch-update={state.kind}
    >
      {flat ? (
        <Typography
          as="h2"
          variant="section-title"
          id="branch-update-heading"
          className="text-content-primary"
        >
          {t('git.branchUpdate.updateHeading')}
        </Typography>
      ) : (
        <WorkspaceSection.Header
          id="branch-update-heading"
          headingTag="h2"
          icon={productIcons.repository}
          title={
            idle ? t('git.branchUpdate.integrationHeading') : t('git.branchUpdate.updateHeading')
          }
          actions={
            state.kind === 'refused' && state.reason === 'not-configured' ? undefined : (
              <span className="font-mono text-body-sm text-content-muted">{integration}</span>
            )
          }
        />
      )}
      {state.kind === 'up-to-date' ? (
        <>
          <Counts ahead={state.ahead} behind={0} />
          <div className="grid gap-1 border-t border-divider pt-3 text-body-sm">
            <span className="flex items-center gap-2 text-content-primary">
              <Icon name="circle-check" size="sm" className="text-status-success" />
              {t('git.branchUpdate.upToDate', { integration })}
            </span>
            <p className="text-content-muted">
              {t('git.branchUpdate.comparedLocal', { integration })}
            </p>
          </div>
        </>
      ) : state.kind === 'behind' ? (
        <Behind
          state={state}
          integration={integration}
          {...(onUpdate ? { onUpdate } : {})}
          {...(onStartPoint ? { onStartPoint } : {})}
        />
      ) : state.kind === 'conflicts' ? (
        <Conflicts conflicts={state.conflicts} {...(state.local ? { local: true } : {})} />
      ) : state.kind === 'resolving' ? (
        <Resolving state={state} />
      ) : state.kind === 'review' ? (
        <Review state={state} />
      ) : state.kind === 'agent-stopped' ? (
        <>
          <InlineNote tone="attention" data-branch-update-agent-stopped="">
            <span className="grid gap-0.5">
              <span className="font-medium text-content-primary">
                {state.cause === 'limit'
                  ? t('git.branchUpdate.agentLimit', { time: state.resetsAt ?? '' })
                  : t('git.branchUpdate.agentCrashed')}
              </span>
              <span>{t('git.branchUpdate.mergeKept')}</span>
            </span>
          </InlineNote>
          <ResolverLine resolver={{ ...state.resolver, running: false }} stopped />
          <Conflicts conflicts={state.conflicts} />
        </>
      ) : state.kind === 'refused' ? (
        <Refused state={state} integration={integration} />
      ) : (
        <>
          <p className="flex items-center gap-2 font-medium text-content-primary">
            <Icon name="circle-check" size="sm" className="text-status-success" />
            {t('git.branchUpdate.completed', { integration })}
          </p>
          <p className="text-body-sm text-content-secondary">{t('git.branchUpdate.pushHint')}</p>
          <section className="grid gap-1 border-t border-divider pt-3 text-body-sm">
            <Typography as="h3" variant="label-md" className="text-content-primary">
              {t('git.branchUpdate.historyHeading')}
            </Typography>
            <p className="flex min-w-0 gap-2">
              <span className="shrink-0 font-mono text-content-muted">{state.sha}</span>
              <span className="min-w-0 break-words font-mono text-content-primary">
                {state.subject}
              </span>
            </p>
            {state.resolver ? (
              <p className="text-content-secondary">
                {t('git.branchUpdate.historyAgent', {
                  count: state.conflicts,
                  agent: state.resolver.agent,
                  session: state.resolver.session,
                })}
              </p>
            ) : null}
          </section>
        </>
      )}
    </Wrapper>
  );
}

/**
 * The Branch status section's body (owner concept 2026-12-16): ahead and behind with Update branch
 * beside them, what they are compared with, then incoming commits and Advanced on demand. While an
 * update is open, Update branch gives way to what is happening.
 */
export function BranchStatus({
  ahead,
  behind,
  bothSides,
  integration,
  commits,
  startPoint,
  merging = false,
  blockers = [],
  advancedOpen = false,
}: {
  readonly ahead: number;
  readonly behind: number;
  readonly bothSides: number;
  readonly integration: string;
  readonly commits: readonly { readonly sha: string; readonly subject: string }[];
  readonly startPoint?: 'available' | 'unavailable';
  readonly merging?: boolean;
  /** What keeps Update branch from running, each with what to do. */
  readonly blockers?: readonly Blocker[];
  /** Story only: Advanced open. */
  readonly advancedOpen?: boolean;
}) {
  const { t } = useTranslation();
  const [incoming, setIncoming] = useState(false);
  const [advanced, setAdvanced] = useState(advancedOpen);
  const blocked = blockers.length > 0;

  return (
    <div className="grid gap-2" data-branch-status="">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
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
        {merging ? null : (
          <Button variant={blocked ? 'secondary' : 'primary'} disabled={blocked}>
            {t('git.branchUpdate.update')}
          </Button>
        )}
      </div>
      <p className="text-body-sm text-content-secondary">
        {merging
          ? t('git.branchUpdate.merging', { integration })
          : `${t('git.branchUpdate.comparedLocalShort', { integration })} · ${t('git.branchUpdate.bothSides', { count: bothSides })}`}
      </p>
      {blocked ? <BlockerLines blockers={blockers} /> : null}
      {merging ? null : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <DisclosureToggle expanded={incoming} onClick={() => setIncoming((open) => !open)}>
              {t('git.branchUpdate.viewIncoming')}
            </DisclosureToggle>
            {startPoint ? (
              <DisclosureToggle expanded={advanced} onClick={() => setAdvanced((open) => !open)}>
                {t('git.branchUpdate.advanced')}
              </DisclosureToggle>
            ) : null}
          </div>
          {incoming ? (
            <ul className="grid gap-0.5 text-body-sm text-content-secondary">
              {commits.map((commit) => (
                <li key={commit.sha} className="flex min-w-0 gap-2">
                  <span className="shrink-0 font-mono text-content-muted">{commit.sha}</span>
                  <span className="min-w-0 truncate">{commit.subject}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {advanced && startPoint ? (
            <div className="text-body-sm text-content-secondary">
              {startPoint === 'unavailable' ? (
                <StartPointUnavailable integration={integration} />
              ) : (
                <div className="grid gap-2">
                  <p>{t('git.branchUpdate.startPointHint', { integration })}</p>
                  <div>
                    <Button size="sm" variant="secondary">
                      {t('git.branchUpdate.startPointAction')}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Stop agent & abort's confirmation (reviewer's option c, pending the owner's decision). */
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

/** Update branch's confirmation: what merges into what, and its consequences. */
export function BranchUpdatePreviewDialog({
  integration,
  branch,
  consequences,
  pending = false,
}: {
  readonly integration: string;
  readonly branch: string;
  readonly consequences: PreviewConsequences;
  readonly pending?: boolean;
}) {
  const { t } = useTranslation();
  const { stashes, projectHome, otherSpecs } = consequences;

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
              <InlineNote tone="attention">
                <span className="grid gap-0.5">
                  <span className="font-medium text-content-primary">
                    {t('git.branchUpdate.projectHomeWarning', { count: projectHome.paths.length })}
                  </span>
                  {projectHome.runs.length > 0 ? (
                    <span>
                      {t('git.branchUpdate.runsStop', { count: projectHome.runs.length })}
                    </span>
                  ) : null}
                </span>
              </InlineNote>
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
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary" disabled={pending}>
              {t('common.cancel')}
            </Button>
          </AlertDialogCancel>
          <Button
            variant={pending ? 'secondary' : 'primary'}
            disabled={pending}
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

/**
 * The advanced Update from start point (design 8.2): what may be lost, file by file, the owner's
 * explicit assertion, a destructive confirm. Never presented as a detected squash.
 */
export function StartPointDialog({
  integration,
  branch,
  commit,
  startedFrom,
  files,
  bothSides,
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
          <div className="grid gap-1" data-branch-update-skipped="">
            <InlineNote tone={lost > 0 ? 'danger' : 'info'}>
              <span className="grid gap-0.5">
                <span className="font-medium text-content-primary">
                  {lost > 0
                    ? t('git.branchUpdate.workLost', { count: lost })
                    : t('git.branchUpdate.startPointSkips', {
                        count: files.length,
                        integration,
                        commit,
                      })}
                </span>
                <span>
                  {lost > 0
                    ? `${t('git.branchUpdate.startPointSkips', { count: files.length, integration, commit })} ${t('git.branchUpdate.startPointSkipsBody', { integration })}`
                    : t('git.branchUpdate.startPointSame', { integration })}
                </span>
              </span>
            </InlineNote>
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
                        <li key={file.path} className="flex min-w-0 flex-wrap gap-x-2">
                          <span className="min-w-0 break-all font-mono text-content-primary">
                            {file.path}
                          </span>
                          <span
                            className={
                              file.dropped > 0 ? 'text-status-danger' : 'text-content-muted'
                            }
                          >
                            {file.dropped > 0
                              ? t('git.branchUpdate.fileDiffers', { count: file.dropped })
                              : t('git.branchUpdate.fileSame', { integration })}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p>
                      {t('git.branchUpdate.startedFrom', { startedFrom, commit })}{' '}
                      {t('git.branchUpdate.startPointBothSides', bothSides)}
                    </p>
                  </div>
                </Collapsible.Content>
              </Collapsible>
            </div>
          </div>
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
          <Button variant="destructive" disabled={!consented}>
            {t('git.branchUpdate.startPointConfirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
