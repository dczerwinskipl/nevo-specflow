import { Icon, Typography } from '@nevo/ui';
import { GitPullRequest } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { type RepoContext } from '../../specs/read-model';

/** What the Working tree section states, when the caller knows more than the repo context. */
export interface RepositoryWorkingTree {
  readonly state: 'clean' | 'dirty' | 'merge';
  readonly count: number;
}

export interface RepositoryViewProps {
  readonly showHeading?: boolean;
  readonly repoContext?: RepoContext;
  readonly onGoToChanges: () => void;
  /**
   * The Branch status body (#264, mock only so far): ahead/behind, Update branch and its details.
   * Without it the section says the integration was not checked.
   */
  readonly branchStatus?: ReactNode;
  /** An open branch update (conflicts, resolving, recovery): its section, right after Branch status. */
  readonly operation?: ReactNode;
  /** The working tree as the operation knows it (a merge in progress is never Clean). */
  readonly workingTree?: RepositoryWorkingTree;
}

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
    <section className="grid gap-3 py-5 first:pt-0" data-repository-section={marker}>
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
 * checkout; Branch status (and, while one is open, the branch update); Working tree; Pull requests.
 */
export function RepositoryView({
  repoContext,
  onGoToChanges,
  showHeading = true,
  branchStatus,
  operation,
  workingTree,
}: RepositoryViewProps) {
  const { t } = useTranslation();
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
  const pullRequests = [
    ...(repoContext?.linkedPr ? [{ ...repoContext.linkedPr, status: t('git.panel.prOpen') }] : []),
    ...(repoContext?.otherPrs ?? []),
  ];

  return (
    <div className="grid max-w-content-narrow gap-4 py-2">
      {showHeading ? (
        <Typography as="h2" variant="title-md" className="font-semibold text-content-primary">
          {t('specification.repositoryHeading')}
        </Typography>
      ) : null}

      <div className="divide-y divide-divider" data-repository-panel="">
        <Section marker="checkout">
          <div className="flex min-w-0 items-start gap-3">
            <productIcons.repository
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-content-secondary"
            />
            <div className="grid min-w-0 gap-0.5">
              <span className="font-medium text-content-primary [overflow-wrap:anywhere]">
                {repoContext?.repositoryName ?? t('common.unknown')}
              </span>
              <span className="text-body-sm text-content-secondary">
                {t('git.panel.dedicatedWorktree')}
              </span>
            </div>
          </div>
          <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3">
            <Fact
              label={t('git.panel.currentBranch')}
              value={repoContext?.branch ?? t('common.unknown')}
            />
            <Fact
              label={t('git.panel.integrationBranch')}
              value={repoContext?.baseBranch ?? t('git.panel.integrationNotSet')}
            />
          </dl>
        </Section>

        <Section marker="branch-status" title={t('git.panel.branchStatus')}>
          {branchStatus ?? (
            <p className="text-body-sm text-content-secondary">
              {t('specification.repoNotChecked')}
            </p>
          )}
        </Section>

        {operation ? (
          <div className="py-5" data-repository-section="operation">
            {operation}
          </div>
        ) : null}

        <Section marker="working-tree" title={t('git.panel.workingTree')}>
          <div className="flex min-w-0 items-start gap-3">
            {known ? (
              <Icon
                name={tree.state === 'clean' ? 'circle-check' : 'circle-alert'}
                size="sm"
                className={
                  tree.state === 'clean'
                    ? 'mt-0.5 shrink-0 text-status-success'
                    : 'mt-0.5 shrink-0 text-status-attention'
                }
              />
            ) : null}
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-medium text-content-primary">
                {!known
                  ? t('specification.gitLocalChangesUnknown')
                  : tree.state === 'clean'
                    ? t('git.panel.clean')
                    : tree.state === 'merge'
                      ? t('git.panel.mergeInProgress')
                      : t('git.panel.uncommittedChanges')}
              </span>
              <span className="text-body-sm text-content-secondary">
                {[
                  ...(known ? [t('git.repository.uncommitted', { count: tree.count })] : []),
                  unknown
                    ? t('specification.gitSyncUnknown')
                    : (repoContext?.syncStatus ?? t('common.unknown')),
                ].join(' · ')}
              </span>
            </div>
            <TextAction
              chevron="navigate"
              className="shrink-0 text-body-sm"
              onClick={onGoToChanges}
            >
              {t('git.repository.viewChanges')}
            </TextAction>
          </div>
        </Section>

        <Section marker="pull-requests" title={t('git.panel.pullRequests')}>
          {pullRequests.length > 0 ? (
            <ul className="grid gap-3">
              {pullRequests.map((pr) => (
                <li key={pr.number} className="flex min-w-0 items-start gap-3">
                  <GitPullRequest
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-status-success"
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
      </div>
    </div>
  );
}
