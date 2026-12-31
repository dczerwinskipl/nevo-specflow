import type { ReactNode } from 'react';
import { Icon, Spinner } from '@nevo/ui';
import { ArrowDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../shared/product-icons';
import { moment } from '../../change-requests/changeRequestView';
import { CiStateIcon } from '../../change-requests/stateIcons';
import { GitNotice } from '../../remote/GitNotice';
import { fetchFailure } from '../../remote/remoteView';
import { Said } from '../../repository/sections/Row';
import { Note, SectionActionButton } from '../../repository/sections/Section';
import { integrationCi, integrationStand } from '../model/integration';
import type { ShownRepository } from '../useProjectRepository';

/** In line with the branch's name, after its icon. */
const AFTER_ICON = 'pl-[calc(var(--spacing-icon-md)+0.5rem)]';

const Facts = ({
  children,
  role,
}: {
  readonly children: ReactNode;
  readonly role?: 'alert' | 'status' | undefined;
}) => (
  <div
    className={`${AFTER_ICON} flex flex-wrap items-center gap-x-2 text-body-sm text-content-secondary pointer-coarse:text-body-md`}
    role={role}
  >
    {children}
  </div>
);

/** How old what the page shows is, and the way to read it again. */
function Freshness({ page }: { readonly page: ShownRepository }) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { repository, git, fetch } = page;
  const time = (at: string | number) => moment(new Date(at).toISOString(), now, i18n.language);
  if (git.isError) {
    return (
      <Facts role="alert">
        <span>{t('git.page.notRead', { time: time(git.dataUpdatedAt) })}</span>
        <TextAction disabled={git.isFetching} onClick={() => void git.refetch()}>
          {t('common.refresh')}
        </TextAction>
      </Facts>
    );
  }

  const { remote, fetch: last } = repository;
  if (!remote) {
    return null;
  }

  if (fetch.isRunning) {
    return (
      <Facts role="status">
        <Spinner size="sm" />
        {t('git.page.fetching')}
      </Facts>
    );
  }

  const failure = fetchFailure({
    remote,
    ...(fetch.isUnanswered
      ? { fetch: { failure: { kind: 'other' } } }
      : last
        ? { fetch: last }
        : {}),
  });
  const at = last?.at === undefined ? undefined : time(last.at);

  return (
    <Facts role={failure ? 'status' : undefined}>
      <span>
        {failure
          ? [say(failure.text), ...(at ? [t('git.page.dataFrom', { time: at })] : [])].join(' ')
          : at
            ? t('git.page.fetched', { time: at })
            : t('git.page.neverFetched')}
      </span>
      {fetch.run ? (
        <TextAction onClick={fetch.run} data-fetch-action="">
          {t(failure ? 'common.refresh' : 'git.page.fetch')}
        </TextAction>
      ) : null}
    </Facts>
  );
}

/** What CI says of it at the host, with its time where the last read failed. */
function useCi({ repository, host }: ShownRepository) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { data } = host;
  const ci = integrationCi(repository.integration, data);
  if (!ci || data?.status !== 'available') {
    return undefined;
  }

  const readAt = data.failure || host.isError ? data.readAt : undefined;

  return {
    state: ci.state,
    isOld: readAt !== undefined,
    text: [
      t('git.page.sentence', { text: say(ci.text) }),
      ...(readAt ? [t('git.page.dataFrom', { time: moment(readAt, now, i18n.language) })] : []),
    ].join(' '),
  };
}

/** The integration branch: how fresh the page is, the branch against the remote's, and its CI. */
export function MainBranch({ page }: { readonly page: ShownRepository }) {
  const { t } = useTranslation();
  const say = useMessage();
  const { repository, pull } = page;
  const { integration, remote, can } = repository;
  const stand = integrationStand(repository);
  const ci = useCi(page);
  const ref = integration?.remote?.ref ?? integration?.branch ?? '';
  const isAllWell = stand.kind === 'level' && ci?.state === 'passed' && !ci.isOld;
  const behind = 'behind' in stand ? stand.behind : 0;

  return (
    <div className="grid min-w-0 gap-3 pb-4" data-project-main="">
      <div className="grid min-w-0 gap-1">
        {integration ? (
          <div className="flex min-w-0 items-start gap-2">
            <span className="flex h-5 w-icon-md shrink-0 items-center justify-center pointer-coarse:h-6">
              <Icon name={productIcons.repository} size="sm" className="text-content-secondary" />
            </span>
            <span className="min-w-0 text-body-md font-medium wrap-anywhere text-content-primary pointer-coarse:text-title-md">
              {integration.branch}
            </span>
          </div>
        ) : null}
        <Freshness page={page} />
      </div>
      <div className="grid min-w-0 gap-2">
        {stand.kind === 'apart' ? (
          <Said icon="info">{say(stand.text)}</Said>
        ) : stand.kind === 'level' ? (
          <Said icon="check" tone="text-status-success">
            {t('git.page.sentence', { text: t('git.remote.inSync', { remote: ref }) })}
            {isAllWell ? ` ${ci.text}` : null}
          </Said>
        ) : behind > 0 ? (
          <div className="grid min-w-0 gap-2">
            <div className="flex min-h-6 min-w-0 items-center gap-2 pointer-coarse:min-h-9">
              <Said icon={ArrowDown}>
                {t('git.project.main.behind', { count: behind, remote: remote?.name })}
              </Said>
              {stand.kind === 'behind' && can.pullIntegration && integration ? (
                <SectionActionButton
                  reasonId="project-pull-reason"
                  action={{
                    label: t('git.remote.pull'),
                    state: pull.isRunning
                      ? { kind: 'running', label: { key: 'git.remote.pulling' } }
                      : { kind: 'ready' },
                    onPress: () => pull.run(integration.branch),
                  }}
                />
              ) : null}
            </div>
            {stand.kind === 'own-commits' ? (
              <div className={AFTER_ICON}>
                <Note>{t('git.project.main.diverged', { branch: integration?.branch })}</Note>
              </div>
            ) : null}
            {pull.notice && !pull.isRunning ? (
              <div className={AFTER_ICON}>
                <GitNotice
                  tone={pull.notice.tone}
                  text={pull.notice.text}
                  detail={pull.notice.detail}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        {ci && !isAllWell ? (
          <div className="flex min-w-0 items-start gap-2 text-body-sm text-content-primary pointer-coarse:text-body-md">
            <span className="flex h-[1lh] w-icon-md shrink-0 items-center justify-center">
              <CiStateIcon state={ci.state} />
            </span>
            <span className="min-w-0">
              {/* Of the remote's branch, not of what is here. */}
              {stand.kind === 'level' ? ci.text : `${ref}: ${ci.text}`}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
