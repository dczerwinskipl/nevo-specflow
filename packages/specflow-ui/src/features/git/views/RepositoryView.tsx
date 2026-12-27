import type { WorkspaceCheckout } from '@nevo/specflow-contracts/specs/workspace';
import { DescriptionList, Icon, Typography, cn } from '@nevo/ui';
import { GitPullRequest } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import {
  mainColumnItem,
  mainSecondaryGrid,
  secondaryInline,
  useMainSecondaryLayout,
  workspaceSectionDivider,
} from '../../../shared/workspace-section';
import { type RepoContext } from '../../specs/read-model';

/** What the Working tree section states, when the caller knows more than the repo context. */
export interface RepositoryWorkingTree {
  readonly state: 'clean' | 'dirty' | 'merge';
  readonly count: number;
  /**
   * More files than SpecFlow can tell apart (the checkout's Git state): `count` is a lower bound,
   * so the line says so instead of a number (as the Overview's Repository block does).
   */
  readonly incomplete?: boolean;
  /** A merge SpecFlow did not start: this screen has no Continue or Abort for it, Git has. */
  readonly startedInGit?: boolean;
}

export interface RepositoryViewProps {
  readonly showHeading?: boolean;
  readonly repoContext?: RepoContext;
  /**
   * The checkout as registered (main folder or worktree, the branch Create made for it, the
   * configured integration branch): never presented as its current Git state.
   */
  readonly checkout?: WorkspaceCheckout;
  /** The checkout's current branch as Git shows it, read on this screen (no repo context). */
  readonly currentBranch?: string;
  /** The integration branch the branch status compares with, read on this screen (no repo context). */
  readonly integrationBranch?: string;
  /** The project's Git remote (`origin · github.com`); absent: there is none, nothing is said. */
  readonly remote?: string | undefined;
  /** What to push to or pull from the remote, above Working tree (no title: nothing waits). */
  readonly remoteSection?:
    { readonly title?: string | undefined; readonly body: ReactNode } | undefined;
  /** The pull requests of the branch, as the Git host has them; absent: nothing is said. */
  readonly pullRequests?: ReactNode;
  /** What needs a decision before the rest of the screen: the branch and the remote diverged. */
  readonly attention?: ReactNode;
  /** Opens the Changes page; absent where it is not available (no link offered). */
  readonly onGoToChanges?: (() => void) | undefined;
  /**
   * The Branch status body (#264): ahead/behind, Update branch and its details,
   * and an open or just-finished branch update in the same section. Without it the section says
   * the integration was not checked. It places the section's `heading` itself: Update branch stands
   * beside the heading and the lines under it.
   */
  readonly branchStatus?: ((heading: ReactNode) => ReactNode) | undefined;
  /** The working tree as the operation knows it (a merge in progress is never Clean). */
  readonly workingTree?: RepositoryWorkingTree;
}

function SectionHeading({ children }: { readonly children: string }) {
  return (
    <Typography as="h2" variant="section-title" className="text-content-primary">
      {children}
    </Typography>
  );
}

/** A flat section of the panel: its heading, then its content. A divider separates sections. */
function Section({
  title,
  children,
  marker,
  className,
}: {
  readonly title?: string | undefined;
  readonly children: ReactNode;
  readonly marker: string;
  readonly className?: string;
}) {
  return (
    <section className={cn('grid gap-2', className)} data-repository-section={marker}>
      {title ? <SectionHeading>{title}</SectionHeading> : null}
      {children}
    </section>
  );
}

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <DescriptionList.Item>
      <DescriptionList.Term>{label}</DescriptionList.Term>
      <DescriptionList.Detail className="text-[1rem] leading-6">{value}</DescriptionList.Detail>
    </DescriptionList.Item>
  );
}

/**
 * The Repository screen of a Specification (#264 owner concept, 2026-12-16): one flat panel of
 * sections, related facts in columns and each action beside the data it acts on. Repository and
 * checkout; Branch status (with the branch update, while one is open); Pull requests; Remote; Working
 * tree.
 *
 * On a wide screen (#428, layout A) the work screens' Main + Secondary arrangement
 * (`useMainSecondaryLayout`, from 1040 px of content width, down to 1024 px shrinking): Repository
 * and checkout spans both columns, Branch status and Pull requests are Main, Remote and Working tree
 * are the 320 px Secondary. Below it one column of `content-narrow`, in the same DOM order.
 */
export function RepositoryView({
  repoContext,
  checkout,
  currentBranch,
  integrationBranch,
  onGoToChanges,
  showHeading = true,
  branchStatus,
  workingTree,
  remote,
  remoteSection,
  pullRequests,
  attention,
}: RepositoryViewProps) {
  const { t } = useTranslation();
  // Secondary always holds Working tree: the arrangement follows the content width alone.
  const { twoColumns, setRoot, setSentinel, setSecondary } = useMainSecondaryLayout(true);
  const unknown = repoContext?.freshness === 'unknown';
  const tree: RepositoryWorkingTree | undefined =
    workingTree ??
    (typeof repoContext?.uncommittedCount === 'number'
      ? {
          state: repoContext.uncommittedCount > 0 ? 'dirty' : 'clean',
          count: repoContext.uncommittedCount,
        }
      : undefined);
  const known = tree !== undefined && !unknown;
  const branch = repoContext?.branch ?? currentBranch;
  const integration =
    repoContext?.baseBranch ?? integrationBranch ?? checkout?.integrationBranch?.branch;
  // The branch Create made, as registered: named only where it is not the branch shown as current.
  const specificationBranch =
    checkout?.createdBranch !== undefined && checkout.createdBranch !== branch
      ? checkout.createdBranch
      : undefined;
  const repositoryName = repoContext?.repositoryName;
  // Only a source that has one says it: no placeholder for the sync status the Engine does not read.
  const syncStatus = unknown ? t('specification.gitSyncUnknown') : repoContext?.syncStatus;
  const treeLine = [
    ...(known && tree.incomplete ? [t('git.repository.incomplete')] : []),
    // Every conflict resolved to the branch's own version leaves a merge without a changed file.
    ...(known && !tree.incomplete && !(tree.startedInGit && tree.count === 0)
      ? [t('git.repository.uncommitted', { count: tree.count })]
      : []),
    ...(known && tree.startedInGit ? [t('git.panel.mergeStartedInGit')] : []),
    ...(syncStatus ? [syncStatus] : []),
  ].join(' · ');
  const projectedPullRequests = [
    ...(repoContext?.linkedPr ? [{ ...repoContext.linkedPr, status: t('git.panel.prOpen') }] : []),
    ...(repoContext?.otherPrs ?? []),
  ];

  return (
    <div className="min-w-0">
      <div className="grid min-w-0 gap-4 not-empty:mb-4">
        {showHeading ? (
          <Typography as="h2" variant="title-md" className="font-semibold text-content-primary">
            {t('specification.repositoryHeading')}
          </Typography>
        ) : null}
        {attention}
      </div>
      <div className="min-w-0">
        {/* Measured instead of the content, whose height changes with the arrangement. */}
        <div ref={setSentinel} aria-hidden="true" className="h-0" />
        {/* The same keyed children in both arrangements; only the boxes change. */}
        <div
          ref={setRoot}
          className={cn('min-w-0', twoColumns ? mainSecondaryGrid : 'grid max-w-content-narrow')}
          data-repository-panel=""
          data-repository-columns={twoColumns ? 2 : 1}
        >
          <Section
            key="checkout"
            marker="checkout"
            className={cn('pb-3 md:pb-4', twoColumns && 'col-span-2')}
          >
            <div className="flex min-w-0 items-center gap-2">
              <productIcons.repository
                aria-hidden="true"
                className="block size-icon-md shrink-0 text-content-secondary"
              />
              <div className="grid min-w-0 gap-0.5">
                {repositoryName ? (
                  <span className="font-medium text-content-primary [overflow-wrap:anywhere]">
                    {repositoryName}
                  </span>
                ) : null}
                {/* Without a known name the checkout line stands on its own, as the title. */}
                <span
                  className={
                    repositoryName
                      ? 'text-body-sm text-content-secondary'
                      : 'font-medium text-content-primary'
                  }
                >
                  {checkout?.kind === 'primary'
                    ? t('git.panel.mainFolder')
                    : t('git.panel.dedicatedWorktree')}
                </span>
              </div>
            </div>
            {/* Each value starts at its label: a wrapped branch name never moves its neighbour. As a
              band across both columns the facts take one row, the third over the side column. */}
            <DescriptionList
              layout="stacked"
              className={cn(
                'items-start',
                twoColumns
                  ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_20rem] gap-x-12'
                  : 'sm:grid-cols-2',
              )}
            >
              <Fact label={t('git.panel.currentBranch')} value={branch ?? t('common.unknown')} />
              <Fact
                label={t('git.panel.integrationBranch')}
                value={integration ?? t('git.panel.integrationNotSet')}
              />
              {remote ? <Fact label={t('git.remote.fact')} value={remote} /> : null}
              {specificationBranch ? (
                <Fact label={t('git.panel.specificationBranch')} value={specificationBranch} />
              ) : null}
            </DescriptionList>
          </Section>

          <div
            key="main"
            className={twoColumns ? cn(mainColumnItem, 'row-start-2 self-start') : 'contents'}
          >
            <Section
              marker="branch-status"
              {...(branchStatus ? {} : { title: t('git.panel.branchStatus') })}
              className={workspaceSectionDivider}
            >
              {branchStatus?.(<SectionHeading>{t('git.panel.branchStatus')}</SectionHeading>) ?? (
                <p className="text-body-sm text-content-secondary">
                  {t('specification.repoNotChecked')}
                </p>
              )}
            </Section>
            {pullRequests ? (
              <Section marker="pull-requests" className={workspaceSectionDivider}>
                {pullRequests}
              </Section>
            ) : null}
          </div>

          {/* Secondary: one column-2 child beside Main; in one column its sections continue it. */}
          <div
            key="secondary"
            ref={setSecondary}
            className={twoColumns ? 'col-start-2 row-start-2 min-w-0 self-start' : secondaryInline}
            data-repository-secondary=""
          >
            {remoteSection ? (
              <Section
                marker="remote"
                title={remoteSection.title}
                className={workspaceSectionDivider}
              >
                {remoteSection.body}
              </Section>
            ) : null}

            <Section
              marker="working-tree"
              title={t('git.panel.workingTree')}
              className={workspaceSectionDivider}
            >
              <div className="flex min-w-0 items-center gap-2">
                {known ? (
                  <Icon
                    name={tree.state === 'clean' ? 'circle-check' : 'triangle-alert'}
                    size="md"
                    className={
                      tree.state === 'clean' ? 'text-status-success' : 'text-status-attention'
                    }
                  />
                ) : null}
                {/* The action wraps under the text rather than narrowing it (long Polish lines). */}
                <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
                    <span className="font-medium text-content-primary">
                      {!known
                        ? t('specification.gitLocalChangesUnknown')
                        : tree.state === 'clean'
                          ? t('git.panel.clean')
                          : tree.state === 'merge'
                            ? t('git.panel.mergeInProgress')
                            : t('git.panel.uncommittedChanges')}
                    </span>
                    {treeLine ? (
                      <span className="text-body-sm text-content-secondary">{treeLine}</span>
                    ) : null}
                  </div>
                  {onGoToChanges ? (
                    <TextAction
                      chevron="navigate"
                      className="shrink-0 text-body-sm"
                      onClick={onGoToChanges}
                    >
                      {t('git.repository.viewChanges')}
                    </TextAction>
                  ) : null}
                </div>
              </div>
            </Section>

            {/* Only a source that knows pull requests (a repository projection) says there are none. */}
            {repoContext && !pullRequests ? (
              <Section
                marker="pull-requests"
                title={t('git.panel.pullRequests')}
                className={workspaceSectionDivider}
              >
                {projectedPullRequests.length > 0 ? (
                  <ul className="grid gap-3">
                    {projectedPullRequests.map((pr) => (
                      <li key={pr.number} className="flex min-w-0 items-center gap-2">
                        <GitPullRequest
                          aria-hidden="true"
                          // Neutral: no read model carries a pull request's state.
                          className="block size-icon-md shrink-0 text-content-secondary"
                        />
                        <div className="grid min-w-0 gap-0.5">
                          <span className="text-content-primary [overflow-wrap:anywhere]">
                            {`#${pr.number} ${pr.title}`}
                          </span>
                          <span className="text-body-sm text-content-secondary">{pr.status}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-body-sm text-content-secondary">{t('git.panel.prNone')}</p>
                )}
              </Section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
