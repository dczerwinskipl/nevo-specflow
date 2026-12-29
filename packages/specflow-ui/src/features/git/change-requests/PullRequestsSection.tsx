import { Button, Icon, Typography } from '@nevo/ui';
import type { ChangeRequest, HostingProvider } from '@nevo/specflow-contracts/specs';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { createsAfter, stateText, titleOf } from './changeRequestView';
import { HostNotice } from './HostNotice';
import { ChangeRequestIcon, HeadlineIcon } from './stateIcons';
import type { PullRequests } from './usePullRequests';

/** `Pull requests` or `Merge requests`, by the provider's word. */
export function PullRequestsHeading({ provider }: { readonly provider: HostingProvider }) {
  const say = useMessage();

  return (
    <Typography as="h2" variant="section-title" className="text-content-primary">
      {say(titleOf(provider))}
    </Typography>
  );
}

/** What stands in the way of an open one, or how it ended. A headline has an icon, the rest only its words. */
function State(props: {
  readonly changeRequest: ChangeRequest;
  readonly provider: HostingProvider;
  readonly integration: string | undefined;
}) {
  const { i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { state, draft, headline } = props.changeRequest;
  const text = say(stateText(props, now, i18n.language));
  if (state === 'open' && headline) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 pl-6.5 text-body-sm text-content-primary @lg:shrink-0 @lg:pl-0">
        <HeadlineIcon headline={headline} />
        {text}
      </span>
    );
  }

  // Its icon says open already.
  return state === 'open' && !draft ? null : (
    <span className="pl-6.5 text-body-sm text-content-secondary @lg:shrink-0 @lg:pl-0">{text}</span>
  );
}

/** The pull requests of the Specification's branch, newest first; each leads to its checks. */
export function PullRequestsSection({
  specId,
  collection,
  pullRequests: {
    provider,
    changeRequests,
    integration,
    readAt,
    failure,
    create,
    refresh,
    refreshing,
    waiting,
  },
  onCreate,
}: {
  readonly specId: string;
  readonly collection: 'current' | 'archive';
  readonly pullRequests: PullRequests;
  readonly onCreate: () => void;
}) {
  const { t } = useTranslation();
  const after = createsAfter(create);

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <PullRequestsHeading provider={provider} />
        {create === 'available' ? (
          <Button
            variant="secondary"
            disabled={waiting}
            onClick={onCreate}
            data-create-pull-request=""
          >
            {t(`git.changeRequests.create.action.${provider.term}`)}
          </Button>
        ) : null}
      </div>
      {after ? (
        <p className="text-body-sm text-content-secondary" data-create-later={after}>
          {t(`git.changeRequests.create.${after}.${provider.term}`)}
        </p>
      ) : null}
      {failure ? (
        <HostNotice
          failure={failure}
          provider={provider}
          readAt={readAt}
          onRefresh={refresh}
          refreshing={refreshing}
        />
      ) : null}
      {changeRequests.length > 0 ? (
        <ul className="@container -my-1.5 grid min-w-0 md:-my-2 divide-y divide-divider">
          {changeRequests.map((changeRequest) => (
            <li key={changeRequest.number} className="min-w-0">
              <Link
                to="/specs/$specId/ci"
                params={{ specId }}
                search={{ collection, number: changeRequest.number }}
                data-pull-request={changeRequest.number}
                className="-mx-2 flex min-h-9 min-w-0 items-center gap-2 rounded-control-inline px-2 py-1.5 text-body-md outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
              >
                {/* In a narrow column the state has a line of its own under the name. */}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <ChangeRequestIcon changeRequest={changeRequest} />
                    <span className="min-w-0 truncate text-content-primary">
                      <span className="text-content-secondary">{changeRequest.reference}</span>{' '}
                      {changeRequest.title}
                    </span>
                  </span>
                  <State
                    changeRequest={changeRequest}
                    provider={provider}
                    integration={integration}
                  />
                </span>
                {/* Where there is no hover to say that the row opens. */}
                <Icon
                  name="chevron-right"
                  size="sm"
                  className="shrink-0 text-content-muted md:hidden [@media(hover:none)]:block"
                />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
