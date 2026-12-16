import type { WorkspaceCheckout } from '@nevo/specflow-contracts/specs/workspace';
import { Collapsible, Icon, Typography } from '@nevo/ui';
import { GitPullRequest } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { useMainSecondaryLayout } from '../../../shared/workspace-section';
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
  /** Opens the Changes page; absent where it is not available (no link offered). */
  readonly onGoToChanges?: (() => void) | undefined;
  /**
   * The Branch status body (#264): ahead/behind, Update branch and its details,
   * and an open or just-finished branch update in the same section. Without it the section says
   * the integration was not checked.
   */
  readonly branchStatus?: ReactNode;
  /**
   * The branch's commit history (#264): a second column where the content is
   * wide enough (the work screens' Main + Secondary rule), else a closed section at the end.
   */
  readonly history?: {
    readonly title: string;
    /** A muted line under the title: what the list is (Git facts only). */
    readonly description?: string;
    readonly content: ReactNode;
  };
  /** Story only: the narrow history section open. */
  readonly historyOpen?: boolean;
  /** The working tree as the operation knows it (a merge in progress is never Clean). */
  readonly workingTree?: RepositoryWorkingTree;
}

/**
 * Content width from which the commit history gets its own column: the sections' 560 px minimum,
 * the 48 px gap and the 320 px column (the work screens' Secondary). The sections keep their
 * narrow reading width when there is room and shrink to 560 px before the history moves under them.
 */
const REPOSITORY_TWO_COLUMN_MIN_WIDTH = 560 + 48 + 320;

/** A flat section of the panel: its heading, then its content. A divider separates sections. */
function Section({
  title,
  children,
  marker,
}: {
  readonly title?: string;
  readonly children: ReactNode;
  readonly marker: string;
}) {
  return (
    <section className="grid gap-3 py-4 first:pt-0" data-repository-section={marker}>
      {title ? (
        <Typography as="h2" variant="section-title" className="text-content-primary">
          {title}
        </Typography>
      ) : null}
      {children}
    </section>
  );
}

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-body-sm text-content-secondary">{label}</dt>
      <dd className="m-0 text-content-primary [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

/**
 * The Repository screen of a Specification (#264 owner concept, 2026-12-16): one flat panel of
 * sections, related facts in columns and each action beside the data it acts on. Repository and
 * checkout; Branch status (with the branch update, while one is open); Working tree; Pull requests.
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
  history,
  historyOpen = false,
}: RepositoryViewProps) {
  const { t } = useTranslation();
  const { twoColumns, secondaryReady, setRoot, setSentinel, setSecondary } = useMainSecondaryLayout(
    history !== undefined,
    {
      minWidth: REPOSITORY_TWO_COLUMN_MIN_WIDTH,
    },
  );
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
    ...(known
      ? [
          tree.incomplete
            ? t('git.repository.incomplete')
            : t('git.repository.uncommitted', { count: tree.count }),
        ]
      : []),
    ...(syncStatus ? [syncStatus] : []),
  ].join(' · ');
  const pullRequests = [
    ...(repoContext?.linkedPr ? [{ ...repoContext.linkedPr, status: t('git.panel.prOpen') }] : []),
    ...(repoContext?.otherPrs ?? []),
  ];

  return (
    <div ref={setRoot} className="min-w-0 py-2" data-repository-columns={twoColumns ? 2 : 1}>
      {/* Measured instead of the content, whose height changes with the arrangement; outside the
        grid, so it adds no gap under the heading. */}
      <div ref={setSentinel} aria-hidden="true" className="h-0" />
      <div className="grid min-w-0 gap-4">
        {showHeading ? (
          <Typography as="h2" variant="title-md" className="font-semibold text-content-primary">
            {t('specification.repositoryHeading')}
          </Typography>
        ) : null}

        <div
          className={
            twoColumns
              ? 'grid grid-cols-[minmax(35rem,var(--spacing-content-narrow))_20rem] items-start gap-x-12'
              : 'max-w-content-narrow'
          }
        >
          <div className="min-w-0 divide-y divide-divider-section" data-repository-panel="">
            <Section marker="checkout">
              <div className="flex min-w-0 items-center gap-3">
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
              {/* Each value starts at its label: a wrapped branch name never moves its neighbour. */}
              <dl className="m-0 grid items-start gap-x-6 gap-y-3 sm:grid-cols-2">
                <Fact label={t('git.panel.currentBranch')} value={branch ?? t('common.unknown')} />
                <Fact
                  label={t('git.panel.integrationBranch')}
                  value={integration ?? t('git.panel.integrationNotSet')}
                />
                {specificationBranch ? (
                  <Fact label={t('git.panel.specificationBranch')} value={specificationBranch} />
                ) : null}
              </dl>
            </Section>

            <Section marker="branch-status" title={t('git.panel.branchStatus')}>
              {branchStatus ?? (
                <p className="text-body-sm text-content-secondary">
                  {t('specification.repoNotChecked')}
                </p>
              )}
            </Section>

            <Section marker="working-tree" title={t('git.panel.workingTree')}>
              <div className="flex min-w-0 items-center gap-3">
                {known ? (
                  <Icon
                    name={tree.state === 'clean' ? 'circle-check' : 'circle-alert'}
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
            {repoContext ? (
              <Section marker="pull-requests" title={t('git.panel.pullRequests')}>
                {pullRequests.length > 0 ? (
                  <ul className="grid gap-3">
                    {pullRequests.map((pr) => (
                      <li key={pr.number} className="flex min-w-0 items-center gap-3">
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
          {history && secondaryReady ? (
            <div
              ref={setSecondary}
              className={twoColumns ? 'grid min-w-0 gap-3' : 'border-t border-divider-section py-4'}
              data-repository-history=""
            >
              {twoColumns ? (
                <>
                  <div>
                    <Typography as="h2" variant="section-title" className="text-content-primary">
                      {history.title}
                    </Typography>
                    {history.description ? (
                      <Typography variant="body-sm" className="mt-0.5 text-content-muted">
                        {history.description}
                      </Typography>
                    ) : null}
                  </div>
                  {history.content}
                </>
              ) : (
                <Collapsible density="inline" defaultExpanded={historyOpen}>
                  {/* The section's own heading is the trigger, so it reads as the sections above. */}
                  <Typography as="h2" variant="section-title" className="text-content-primary">
                    <Collapsible.Trigger>{history.title}</Collapsible.Trigger>
                  </Typography>
                  <Collapsible.Content>
                    <div className="grid gap-3 pt-2">
                      {history.description ? (
                        <p className="text-body-sm text-content-muted">{history.description}</p>
                      ) : null}
                      {history.content}
                    </div>
                  </Collapsible.Content>
                </Collapsible>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
