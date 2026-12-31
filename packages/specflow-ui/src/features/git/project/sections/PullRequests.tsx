import { InlineNote, Skeleton } from '@nevo/ui';
import type {
  HostingProvider,
  HostingUnavailableReason,
  ProjectChangeRequest,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { moment, titleOf } from '../../change-requests/changeRequestView';
import { HostNotice } from '../../change-requests/HostNotice';
import { ChangeRequestIcon, HeadlineIcon } from '../../change-requests/stateIcons';
import { Note, Section } from '../../repository/sections/Section';
import { dayText } from '../../repository/times';
import { activeSpecification } from '../model/branchWork';
import { pullState } from '../model/pullState';
import type { ShownRepository } from '../useProjectRepository';
import { ListRow } from './ListRow';

const LOADING_ROWS = ['w-3/5', 'w-4/5', 'w-1/2'];

/** Why the project shows no pull requests; nothing of one without a remote, which has none. */
function unavailableText(reason: HostingUnavailableReason, remote: string): Message | undefined {
  switch (reason) {
    case 'switched-off':
      return message('git.project.pull.switchedOff');
    case 'unknown-host':
    case 'unsupported':
      return message('git.project.pull.noHost', { remote });
    case 'git-off':
    case 'no-remote':
      return undefined;
  }
}

function PullRow({
  pull,
  provider,
  specId,
}: {
  readonly pull: ProjectChangeRequest;
  readonly provider: HostingProvider;
  /** The active Specification of its branch, whose CI/CD page shows it. */
  readonly specId: string | undefined;
}) {
  const { i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { number, reference, title, url, draft, base, intoIntegration, openedAt } = pull;
  const { headline, text } = pullState(pull, provider);
  const state = [
    say(text),
    // A conflict names the base itself.
    ...(intoIntegration || headline === 'conflict'
      ? []
      : [say(message('git.project.pull.into', { base }))]),
  ];

  return (
    <ListRow
      title={`${reference} ${title}\n${state.join(' · ')}`}
      name={
        <>
          <span className="text-content-muted">{reference}</span> {title}
        </>
      }
      state={
        <span className="flex min-w-0 items-center gap-1.5">
          {headline ? (
            <HeadlineIcon headline={headline} />
          ) : (
            <ChangeRequestIcon changeRequest={{ state: 'open', draft }} size="sm" />
          )}
          <span className="truncate">{state.join(' · ')}</span>
        </span>
      }
      date={dayText(openedAt, now, i18n.language)}
      {...(specId === undefined
        ? { href: url }
        : {
            to: {
              to: '/specs/$specId/ci',
              params: { specId },
              search: { collection: 'current', number },
            },
          })}
    />
  );
}

/** The open pull requests of the project, or why they are not known. */
export function PullRequests({ repository, host }: ShownRepository) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { data } = host;
  if (!repository.remote) {
    return null;
  }

  const refresh = () => void host.refetch();
  const unread = (readAt?: string) => (
    <InlineNote
      announce="status"
      actions={
        <TextAction className="ml-auto" disabled={host.isFetching} onClick={refresh}>
          {t('common.refresh')}
        </TextAction>
      }
    >
      {[
        t('git.page.pullsUnread'),
        ...(readAt ? [t('git.page.dataFrom', { time: moment(readAt, now, i18n.language) })] : []),
      ].join(' ')}
    </InlineNote>
  );

  if (data?.status !== 'available') {
    const text = data && unavailableText(data.reason, repository.remote.name);

    return data && !text ? null : (
      <Section
        marker="project-pulls"
        title={t('git.changeRequests.title.pull-request')}
        lead={text ? <Note>{say(text)}</Note> : host.isError ? unread() : undefined}
      >
        {data || host.isError ? undefined : (
          <div className="grid gap-3 py-1" role="status" aria-label={t('git.page.loading')}>
            {LOADING_ROWS.map((width) => (
              <Skeleton key={width} className={`h-4 max-w-full ${width}`} />
            ))}
          </div>
        )}
      </Section>
    );
  }

  const { provider, changeRequests, more, readAt, failure, fork } = data;
  const specOf = new Map(
    repository.branches.entries.map((branch) => [branch.name, activeSpecification(branch)]),
  );
  const notice = failure ? (
    <HostNotice
      failure={failure}
      provider={provider}
      readAt={readAt}
      onRefresh={refresh}
      refreshing={host.isFetching}
    />
  ) : host.isError ? (
    unread(readAt)
  ) : // An empty list that nobody read says nothing.
  readAt === undefined ? (
    unread()
  ) : undefined;

  return (
    <Section
      marker="project-pulls"
      title={say(titleOf(provider))}
      count={changeRequests.length > 0 ? `${changeRequests.length}${more ? '+' : ''}` : undefined}
      lead={
        notice || fork || (readAt && changeRequests.length === 0) ? (
          <>
            {notice}
            {fork ? (
              <Note>{t('git.project.pull.fork')}</Note>
            ) : readAt && changeRequests.length === 0 ? (
              <Note>{t(`git.project.pull.none.${provider.term}`)}</Note>
            ) : null}
          </>
        ) : undefined
      }
    >
      {changeRequests.length > 0 ? (
        <ul className="min-w-0">
          {changeRequests.map((pull) => (
            <li key={pull.number}>
              <PullRow
                pull={pull}
                provider={provider}
                specId={pull.localBranch === undefined ? undefined : specOf.get(pull.localBranch)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}
