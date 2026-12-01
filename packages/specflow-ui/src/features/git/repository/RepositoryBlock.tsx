import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { Button, Icon, Typography, cn } from '@nevo/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { WorkspaceSection } from '../../../shared/workspace-section';
import { useCheckoutGitState } from '../read-model';

type On = Extract<CheckoutGitState, { git: 'on' }>;

/** The pull request of the branch, when the Runtime knows one. */
export interface RepositoryPullRequest {
  readonly number: number;
  readonly onViewChanges: () => void;
}

/**
 * The one line that says what is blocked, only when something is (owner review 2026-11-30): what
 * waits is derived from the kinds of files (SpecFlow's saves never hold Run with agent).
 */
export function blockerLine(t: TFunction, state: On): string | undefined {
  if (state.files.length === 0 && !state.waits.confirm) {
    return undefined;
  }

  if (state.waits.confirm) {
    return t('git.repository.waitsConfirm');
  }

  if (state.waits.runWithAgent) {
    return t('git.repository.waitsRunAndClose');
  }

  return state.waits.close ? t('git.repository.waitsClose') : undefined;
}

/** A label and its value (Branch, Base): the value right after its label's column, never far away. */
function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <>
      <dt className="text-content-secondary">{label}</dt>
      <dd className="m-0 min-w-0 text-content-primary [overflow-wrap:anywhere]">{value}</dd>
    </>
  );
}

/**
 * The Repository block of the Overview and the Task page (ADR 0029, owner review 2026-11-30): a
 * compact summary of the Specification's checkout, whatever the number of files. It informs; the
 * Commit panel acts. Status, Branch and Base; when files are uncommitted their count, one line of
 * what is blocked (only when something is) and Commit; the pull request when one is known. Nothing
 * when Git is off or the Runtime has no checkout.
 */
export function RepositoryBlock({
  specId,
  onCommit,
  pullRequest,
  headingTag = 'h3',
}: {
  readonly specId: string;
  readonly onCommit: () => void;
  readonly pullRequest?: RepositoryPullRequest;
  readonly headingTag?: 'h2' | 'h3';
}) {
  const { t } = useTranslation();
  const { hidden, state, refetch } = useCheckoutGitState(specId);
  if (hidden) {
    return null;
  }

  const count = state?.files.length ?? 0;
  const blocker = state ? blockerLine(t, state) : undefined;

  return (
    <WorkspaceSection aria-labelledby={`repository-${specId}`} data-git-repository="">
      <WorkspaceSection.Header
        id={`repository-${specId}`}
        title={t('git.repository.heading')}
        icon={productIcons.repository}
        headingTag={headingTag}
        actions={
          state && count === 0 && !state.incomplete ? (
            <span className="flex items-center gap-1.5 text-body-sm text-content-secondary">
              <Icon name="circle-check" size="sm" className="text-status-success" />
              {t('git.repository.upToDate')}
            </span>
          ) : undefined
        }
      />
      {state ? (
        <>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm">
            <Fact label={t('git.repository.branch')} value={state.branch} />
            {state.base ? <Fact label={t('git.repository.base')} value={state.base} /> : null}
          </dl>
          {count > 0 || state.incomplete ? (
            <div className="flex min-w-0 items-start gap-3 border-t border-border-default pt-3">
              <productIcons.changedFiles
                aria-hidden="true"
                // Yellow is waiting or attention (Visual conventions): only while an action waits.
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  blocker && !state.incomplete ? 'text-status-attention' : 'text-content-muted',
                )}
              />
              <div className="grid min-w-0 flex-1 gap-0.5">
                <Typography as="p" variant="body-sm" className="font-medium text-content-primary">
                  {t('git.repository.uncommitted', { count })}
                </Typography>
                {state.incomplete ? (
                  <Typography as="p" variant="body-sm" className="text-content-secondary">
                    {t('git.repository.incomplete')}
                  </Typography>
                ) : blocker ? (
                  <Typography as="p" variant="body-sm" className="text-content-secondary">
                    {blocker}
                  </Typography>
                ) : null}
              </div>
              {!state.incomplete && count > 0 ? (
                <Button size="sm" leadingIcon={productIcons.commit} onClick={onCommit}>
                  {t('git.repository.commit')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {pullRequest ? (
            <div className="flex min-w-0 items-center justify-between gap-3 border-t border-border-default pt-3 text-body-sm">
              <span className="text-content-primary">
                {t('common.pullRequestNumber', { number: pullRequest.number })}
              </span>
              <TextAction onClick={pullRequest.onViewChanges}>
                {t('git.repository.viewChanges')}
              </TextAction>
            </div>
          ) : null}
        </>
      ) : (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('git.repository.failed')}{' '}
          <TextAction onClick={() => void refetch()}>{t('common.retry')}</TextAction>
        </Typography>
      )}
    </WorkspaceSection>
  );
}
