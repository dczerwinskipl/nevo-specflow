import type { WorkspaceCheckout } from '@nevo/specflow-contracts/specs/workspace';
import { Icon, Typography, cn } from '@nevo/ui';
import { GitPullRequest } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../shared/actions';
import { productIcons } from '../../shared/product-icons';
import { useMainSecondaryLayout } from '../../shared/workspace-section/mainSecondaryLayout';
import type { RepoContext } from '../../features/specs/read-model';
import type { RepositoryWorkingTree } from '../../features/git/views/RepositoryView';

/*
 * PRESENTATION MOCK ONLY (#428: the Repository page on wide screens). A copy of
 * `features/git/views/RepositoryView.tsx` with the section markup unchanged and only the
 * arrangement switched by `layout`:
 *
 * - `today`: production as it is (one column capped at `max-w-content-narrow`).
 * - `a`: the Overview's and Task screen's Main + Secondary arrangement (`useMainSecondaryLayout`,
 *   from 1040 px of content width, down to 1024 px shrinking): Repository & checkout spans both
 *   columns (as the Overview's identity does), Branch status is Main, Working tree and Pull requests
 *   are the 320 px Secondary column. Below the threshold it is today's column, in today's order.
 * - `b`: one column at the sibling single-column token (`max-w-content-standard`, as the Overview's
 *   one column and the Sessions list), the checkout's facts in up to three columns by the content
 *   width (container query, not the viewport).
 */

export type RepositoryLayout = 'today' | 'a' | 'b';

export interface RepositoryViewMockProps {
  readonly layout: RepositoryLayout;
  readonly repoContext?: RepoContext;
  readonly checkout?: WorkspaceCheckout;
  readonly currentBranch?: string;
  readonly integrationBranch?: string;
  readonly onGoToChanges?: (() => void) | undefined;
  readonly branchStatus?: ReactNode;
  readonly workingTree?: RepositoryWorkingTree;
}

function Section({
  title,
  children,
  marker,
  className,
}: {
  readonly title?: string;
  readonly children: ReactNode;
  readonly marker: string;
  readonly className?: string;
}) {
  return (
    <section className={cn('grid gap-3 py-4', className)} data-repository-section={marker}>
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

const divider = 'border-t border-divider-section';

export function RepositoryViewMock({
  layout,
  repoContext,
  checkout,
  currentBranch,
  integrationBranch,
  onGoToChanges,
  branchStatus,
  workingTree,
}: RepositoryViewMockProps) {
  const { t } = useTranslation();
  const { twoColumns, setRoot, setSentinel, setSecondary } = useMainSecondaryLayout(layout === 'a');
  const columns = layout === 'a' && twoColumns;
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
  const specificationBranch =
    checkout?.createdBranch !== undefined && checkout.createdBranch !== branch
      ? checkout.createdBranch
      : undefined;
  const repositoryName = repoContext?.repositoryName;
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

  const factsGrid =
    layout === 'b'
      ? 'm-0 grid items-start gap-x-6 gap-y-3 @min-[36rem]/facts:grid-cols-2 @min-[54rem]/facts:grid-cols-3'
      : columns
        ? 'm-0 grid items-start gap-x-6 gap-y-3 grid-cols-3'
        : 'm-0 grid items-start gap-x-6 gap-y-3 sm:grid-cols-2';

  const checkoutSection = (
    <Section key="checkout" marker="checkout" className={cn('pt-0', columns && 'col-span-2 pb-5')}>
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
      {/* B: the facts' columns follow the section's width (a container query on this wrapper). */}
      <div className="@container/facts min-w-0">
        <dl className={factsGrid}>
          <Fact label={t('git.panel.currentBranch')} value={branch ?? t('common.unknown')} />
          <Fact
            label={t('git.panel.integrationBranch')}
            value={integration ?? t('git.panel.integrationNotSet')}
          />
          {specificationBranch ? (
            <Fact label={t('git.panel.specificationBranch')} value={specificationBranch} />
          ) : null}
        </dl>
      </div>
    </Section>
  );

  const branchStatusSection = (
    <Section
      key="branch-status"
      marker="branch-status"
      title={t('git.panel.branchStatus')}
      className={columns ? cn(divider, 'col-start-1 min-w-0 self-start content-start') : divider}
    >
      {branchStatus ?? (
        <p className="text-body-sm text-content-secondary">{t('specification.repoNotChecked')}</p>
      )}
    </Section>
  );

  const workingTreeSection = (
    <Section
      key="working-tree"
      marker="working-tree"
      title={t('git.panel.workingTree')}
      className={divider}
    >
      <div className="flex min-w-0 items-center gap-3">
        {known ? (
          <Icon
            name={tree.state === 'clean' ? 'circle-check' : 'circle-alert'}
            size="md"
            className={tree.state === 'clean' ? 'text-status-success' : 'text-status-attention'}
          />
        ) : null}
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
  );

  const pullRequestsSection = repoContext ? (
    <Section
      key="pull-requests"
      marker="pull-requests"
      title={t('git.panel.pullRequests')}
      className={divider}
    >
      {pullRequests.length > 0 ? (
        <ul className="grid gap-3">
          {pullRequests.map((pr) => (
            <li key={pr.number} className="flex min-w-0 items-center gap-3">
              <GitPullRequest
                aria-hidden="true"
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
  ) : null;

  const width =
    layout === 'today'
      ? 'max-w-content-narrow'
      : layout === 'b'
        ? 'max-w-content-standard'
        : columns
          ? ''
          : 'max-w-content-narrow';

  return (
    <div className="min-w-0 py-2" data-mock-repository-layout={layout}>
      <div ref={setSentinel} aria-hidden="true" className="h-0 w-full" />
      <div
        ref={setRoot}
        className={cn(
          'min-w-0',
          width,
          columns ? 'grid grid-cols-[minmax(0,1fr)_20rem] gap-x-12' : 'grid',
        )}
        data-repository-panel=""
        data-columns={columns ? 2 : 1}
      >
        {checkoutSection}
        {branchStatusSection}
        {/* Secondary: one column-2 child spanning Main's rows; in one column its sections continue it. */}
        <div
          key="secondary"
          ref={setSecondary}
          className={columns ? 'col-start-2 row-start-2 min-w-0 self-start' : 'contents'}
        >
          {workingTreeSection}
          {pullRequestsSection}
        </div>
      </div>
    </div>
  );
}
