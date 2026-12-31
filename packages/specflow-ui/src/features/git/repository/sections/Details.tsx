import type { ReactNode } from 'react';
import { Button, Collapsible, Spinner } from '@nevo/ui';
import type { WorkspaceCheckout } from '@nevo/specflow-contracts/specs/workspace';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { GitNotice } from '../../remote/GitNotice';
import type { LocalIntegration } from '../../remote/useRemoteActions';
import { laterChanges } from '../model/integration';
import type { BranchPageState } from '../page/branchPageState';

/** What is known of the checkout besides its Git state. */
export interface RegisteredCheckout {
  readonly repositoryName?: string | undefined;
  readonly checkout?: WorkspaceCheckout | undefined;
}

const folderOf = ({ checkout }: RegisteredCheckout): Message =>
  message(
    checkout?.kind === 'primary' ? 'git.page.details.mainFolder' : 'git.page.details.worktree',
  );

const Fact = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="contents">
    <dt className="text-content-secondary">{label}</dt>
    <dd className="m-0 min-w-0 wrap-anywhere text-content-primary">{children}</dd>
  </div>
);

/** The project's local integration branch, which other tools read, and a pull of it. */
function Local({ local, remote }: { readonly local: LocalIntegration; readonly remote: string }) {
  const { t } = useTranslation();

  return (
    <>
      <dt className="flex min-h-7 items-center text-content-secondary pointer-coarse:min-h-11">
        {t('git.page.details.local', { branch: local.branch })}
      </dt>
      <dd className="m-0 flex min-h-7 min-w-0 flex-wrap items-center justify-between gap-2 text-content-primary pointer-coarse:min-h-11">
        {local.hasOwn
          ? t('git.page.details.localOwn', { remote })
          : t('git.page.details.localBehind', {
              count: local.behind,
              ref: `${remote}/${local.branch}`,
            })}
        {local.isPulling ? (
          <span className="flex items-center gap-1.5 text-content-secondary" role="status">
            <Spinner size="sm" />
            {t('git.page.running.pull')}
          </span>
        ) : local.onPull ? (
          <Button
            size="sm"
            variant="secondary"
            aria-label={t('git.page.details.pullLocal', { branch: local.branch })}
            onClick={local.onPull}
          >
            {t('git.page.action.pull')}
          </Button>
        ) : null}
      </dd>
    </>
  );
}

/** What is needed rarely: where the branch is connected, in full, closed until asked for. */
export function Details({
  page: { model, remote, update },
  registered,
  folder = folderOf(registered),
}: {
  readonly page: BranchPageState;
  readonly registered: RegisteredCheckout;
  /** Where it is checked out; without it as the Specification registered it. */
  readonly folder?: Message | undefined;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { repositoryName, checkout } = registered;
  const target = model.target ?? checkout?.integrationBranch?.branch;
  const { targetRef } = model;
  const own = checkout?.createdBranch;
  const { name = '', host } = remote?.state.remote ?? {};
  const later = laterChanges(model);

  return (
    <div data-repository-details="">
      <Collapsible className="-ml-2.5">
        <Collapsible.Trigger className="text-body-sm pointer-coarse:min-h-11 pointer-coarse:text-body-md">
          {t('git.page.details.title')}
        </Collapsible.Trigger>
        <Collapsible.Content>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 py-2 text-body-sm pointer-coarse:text-body-md">
            {repositoryName ? (
              <Fact label={t('git.page.details.repository')}>{repositoryName}</Fact>
            ) : null}
            <Fact label={t('git.page.details.checkout')}>{say(folder)}</Fact>
            {remote ? (
              <Fact label={t('git.page.details.remote')}>
                {host === undefined ? name : `${name}, ${host}`}
              </Fact>
            ) : null}
            {model.isIntegration ? null : (
              <Fact label={t('git.page.details.target')}>
                {target ?? t('git.page.details.targetNotSet')}
              </Fact>
            )}
            {targetRef && !model.isIntegration ? (
              <Fact label={t('git.page.details.compared')}>
                {targetRef === target
                  ? t('git.page.details.comparedLocal', { branch: target })
                  : targetRef}
              </Fact>
            ) : null}
            {/* Named only where it is not the branch the checkout is on. */}
            {own !== undefined && own !== model.branch ? (
              <Fact label={t('git.page.details.specificationBranch')}>{own}</Fact>
            ) : null}
            {remote?.local ? <Local local={remote.local} remote={name} /> : null}
          </dl>
          {remote?.local?.notice ? (
            <div className="pb-2">
              <GitNotice {...remote.local.notice} />
            </div>
          ) : null}
          {later.length > 0 ? (
            <ul className="m-0 grid list-none gap-1 p-0 pb-2 text-body-sm text-content-secondary pointer-coarse:text-body-md">
              {later.map((line, index) => (
                <li key={index}>{say(line)}</li>
              ))}
            </ul>
          ) : null}
          {update?.onStartPoint ? (
            <div className="grid gap-0.5 pb-1 text-body-sm pointer-coarse:text-body-md">
              <span className="flex min-h-5 items-center pointer-coarse:min-h-11">
                <TextAction onClick={update.onStartPoint}>
                  {t('git.page.details.startPoint')}
                </TextAction>
              </span>
              <span className="text-content-secondary">
                {t('git.page.details.startPointHint', { target: model.target ?? '' })}
              </span>
            </div>
          ) : null}
        </Collapsible.Content>
      </Collapsible>
    </div>
  );
}
