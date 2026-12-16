import { useState, type ReactNode } from 'react';
import {
  Alert,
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
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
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

export type ContinueBlock = 'markers' | 'turn-running' | 'index-changed';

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
    }
  | { readonly kind: 'conflicts'; readonly conflicts: readonly ConflictFile[] }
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
      readonly block?: ContinueBlock;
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
      readonly reason: 'not-configured' | 'missing-ref' | 'start-point-unavailable';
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
    <Badge size="compact" tone={kind === 'content' ? 'neutral' : 'attention'}>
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

function ConflictHeadline({ conflicts }: { readonly conflicts: readonly ConflictFile[] }) {
  const { t } = useTranslation();
  const open = conflicts.some((file) => !file.resolved);

  return (
    <p
      className={`flex items-center gap-2 font-medium ${open ? 'text-status-attention' : 'text-content-primary'}`}
    >
      <Icon
        name={open ? 'triangle-alert' : 'circle-check'}
        size="sm"
        className={open ? undefined : 'text-status-success'}
      />
      {t('git.branchUpdate.conflicts', { count: conflicts.length })}
    </p>
  );
}

/** Who resolves: the agent, its Session (a link) and the Turn's live state. */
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

/** The divider and the actions under it, as in the owner's sketch. */
function Footer({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-divider pt-3">
      {children}
    </div>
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
      <Footer>
        <span className="flex min-w-0 flex-1 items-center gap-2 text-body-sm text-content-secondary">
          <Icon name="download" size="sm" className="shrink-0" />
          {t('git.branchUpdate.available')}
        </span>
        <Button disabled={blocked} onClick={onUpdate}>
          {t('git.branchUpdate.update')}
        </Button>
      </Footer>
      {state.startPoint === 'unavailable' ? (
        <Refused
          state={{ kind: 'refused', reason: 'start-point-unavailable' }}
          integration={integration}
        />
      ) : state.startPoint === 'available' ? (
        <Collapsible density="inline" className="text-body-sm text-content-secondary">
          <Collapsible.Trigger>{t('git.branchUpdate.advanced')}</Collapsible.Trigger>
          <Collapsible.Content>
            <div className="grid gap-2 pt-1">
              <p>{t('git.branchUpdate.startPointHint', { integration })}</p>
              <div>
                <Button size="sm" variant="secondary" disabled={blocked} onClick={onStartPoint}>
                  {t('git.branchUpdate.startPointAction')}
                </Button>
              </div>
            </div>
          </Collapsible.Content>
        </Collapsible>
      ) : null}
    </>
  );
}

function ConflictActions({ continueReason }: { readonly continueReason?: string }) {
  const { t } = useTranslation();

  return (
    <>
      {continueReason ? (
        <p className="text-body-sm text-content-secondary">{continueReason}</p>
      ) : null}
      <Footer>
        <Button leadingIcon={productIcons.agent}>{t('git.branchUpdate.resolveWithAgent')}</Button>
        <Button variant="secondary">{t('git.branchUpdate.resolveLocally')}</Button>
        <Button variant="destructive">{t('git.branchUpdate.abort')}</Button>
      </Footer>
    </>
  );
}

function Check({ ok, children }: { readonly ok: boolean; readonly children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Icon
        name={ok ? 'circle-check' : 'circle-alert'}
        size="sm"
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
 * which the Engine cannot check (design 8.3). Continue needs both.
 */
function Review({ state }: { readonly state: Extract<BranchUpdateMockState, { kind: 'review' }> }) {
  const { t } = useTranslation();
  const [included, setIncluded] = useState<ReadonlySet<string>>(new Set(state.included ?? []));
  const [reviewed, setReviewed] = useState(state.reviewed ?? false);
  const marked = state.conflicts.filter((file) => !file.resolved);
  const outsideOpen = state.outside.filter((path) => !included.has(path));
  const technical =
    marked.length === 0 &&
    state.block !== 'turn-running' &&
    state.block !== 'index-changed' &&
    outsideOpen.length === 0;
  const reason =
    marked.length > 0 || state.block !== undefined
      ? undefined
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
          {state.block === 'turn-running' ? (
            <Check ok={false}>
              <span>{t('git.branchUpdate.checkTurnRunning')}</span>
              <span className="text-content-secondary">
                {t('git.branchUpdate.continueWaitsAgent')}
              </span>
            </Check>
          ) : null}
          {marked.length > 0 ? (
            <Check ok={false}>
              <span>{t('git.branchUpdate.checkMarkersLeft', { count: marked.length })}</span>
              <PathList paths={marked.map((file) => file.path)} />
            </Check>
          ) : (
            <Check ok>{t('git.branchUpdate.checkMarkers')}</Check>
          )}
          <Check ok={marked.length === 0}>{t('git.branchUpdate.checkUnmerged')}</Check>
          {state.block === 'index-changed' ? (
            <Check ok={false}>
              <span>{t('git.branchUpdate.checkIndexChanged')}</span>
              <span className="text-content-secondary">
                {t('git.branchUpdate.checkIndexChangedFix')}
              </span>
              <Collapsible density="inline" className="text-content-secondary">
                <Collapsible.Trigger>
                  {t('git.branchUpdate.viewFiles', { count: state.indexChanged?.length ?? 0 })}
                </Collapsible.Trigger>
                <Collapsible.Content>
                  <PathList paths={state.indexChanged ?? []} />
                </Collapsible.Content>
              </Collapsible>
            </Check>
          ) : null}
          {state.outside.length > 0 ? (
            <Check ok={outsideOpen.length === 0}>
              <span>{t('git.branchUpdate.checkOutside', { count: state.outside.length })}</span>
              <span className="text-content-secondary">{t('git.branchUpdate.outsideHint')}</span>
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
      {reason ? <p className="text-body-sm text-content-secondary">{reason}</p> : null}
      <Footer>
        <Button disabled={!technical || !reviewed}>{t('git.branchUpdate.continue')}</Button>
        <Button variant="secondary" disabled={state.block === 'turn-running'}>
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
      : state.reason === 'missing-ref'
        ? [
            t('git.branchUpdate.missingRef', { integration }),
            t('git.branchUpdate.missingRefFix'),
            undefined,
          ]
        : [
            t('git.branchUpdate.startPointUnavailable'),
            t('git.branchUpdate.startPointUnavailableWhy', { integration }),
            t('git.branchUpdate.startPointUnavailableDetails'),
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
}: {
  readonly state: BranchUpdateMockState;
  readonly integration: string;
  readonly onUpdate?: () => void;
  readonly onStartPoint?: () => void;
}) {
  const { t } = useTranslation();
  const idle = state.kind === 'up-to-date' || state.kind === 'behind' || state.kind === 'refused';

  return (
    <Card aria-labelledby="branch-update-heading" role="region" data-branch-update={state.kind}>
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
      {state.kind === 'up-to-date' ? (
        <>
          <Counts ahead={state.ahead} behind={0} />
          <Footer>
            <span className="flex items-center gap-2 text-body-sm text-content-primary">
              <Icon name="circle-check" size="sm" className="text-status-success" />
              {t('git.branchUpdate.upToDate', { integration })}
            </span>
          </Footer>
          <p className="text-body-sm text-content-muted">
            {t('git.branchUpdate.comparedLocal', { integration })}
          </p>
        </>
      ) : state.kind === 'behind' ? (
        <Behind
          state={state}
          integration={integration}
          {...(onUpdate ? { onUpdate } : {})}
          {...(onStartPoint ? { onStartPoint } : {})}
        />
      ) : state.kind === 'conflicts' ? (
        <>
          <ConflictHeadline conflicts={state.conflicts} />
          <ConflictList conflicts={state.conflicts} />
          <ConflictActions />
        </>
      ) : state.kind === 'resolving' ? (
        <>
          <ConflictHeadline conflicts={state.conflicts} />
          <ConflictList conflicts={state.conflicts} />
          <ResolverLine resolver={state.resolver} />
          <p className="text-body-sm text-content-secondary">
            {t('git.branchUpdate.continueWaitsAgent')} {t('git.branchUpdate.onlyYou')}
          </p>
          <Footer>
            <Button disabled>{t('git.branchUpdate.continue')}</Button>
            <Button variant="destructive">{t('git.branchUpdate.abort')}</Button>
          </Footer>
        </>
      ) : state.kind === 'review' ? (
        <Review state={state} />
      ) : state.kind === 'agent-stopped' ? (
        <>
          <Alert
            tone="attention"
            title={
              state.cause === 'limit'
                ? t('git.branchUpdate.agentLimit', { time: state.resetsAt ?? '' })
                : t('git.branchUpdate.agentCrashed')
            }
          >
            {t('git.branchUpdate.mergeKept')}
          </Alert>
          <ConflictHeadline conflicts={state.conflicts} />
          <ConflictList conflicts={state.conflicts} />
          <ResolverLine resolver={{ ...state.resolver, running: false }} stopped />
          <ConflictActions />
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
    </Card>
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
          <Button disabled={pending} aria-busy={pending}>
            {pending ? t('git.branchUpdate.updating') : t('git.branchUpdate.update')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The advanced Update from start point (design 8.2): what may be lost, the owner's explicit
 * assertion, a destructive confirm. Never presented as a detected squash.
 */
export function StartPointDialog({
  integration,
  branch,
  commit,
  startedFrom,
  files,
  bothSides,
  consented: initiallyConsented = false,
}: {
  readonly integration: string;
  readonly branch: string;
  /** F, short. */
  readonly commit: string;
  readonly startedFrom: string;
  /** F's files whose integration-branch version wins. */
  readonly files: readonly string[];
  readonly bothSides: { readonly normal: number; readonly startPoint: number };
  readonly consented?: boolean;
}) {
  const { t } = useTranslation();
  const [consented, setConsented] = useState(initiallyConsented);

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
          <p className="text-content-secondary">
            {t('git.branchUpdate.startedFrom', { startedFrom, commit })}{' '}
            {t('git.branchUpdate.startPointBothSides', bothSides)}
          </p>
          <div className="grid gap-1" data-branch-update-skipped="">
            <InlineNote tone="danger">
              <span className="grid gap-0.5">
                <span className="font-medium text-content-primary">
                  {t('git.branchUpdate.startPointSkips', {
                    count: files.length,
                    integration,
                    commit,
                  })}
                </span>
                <span>{t('git.branchUpdate.startPointSkipsBody', { integration })}</span>
              </span>
            </InlineNote>
            <div className="pl-6">
              <Collapsible density="inline" className="text-content-secondary">
                <Collapsible.Trigger>
                  {t('git.branchUpdate.viewFiles', { count: files.length })}
                </Collapsible.Trigger>
                <Collapsible.Content>
                  <PathList paths={files} />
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
