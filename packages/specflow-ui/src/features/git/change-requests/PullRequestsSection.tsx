import { Icon, Typography } from '@nevo/ui';
import type { ChangeRequest, HostingProvider } from '@nevo/specflow-contracts/specs';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { message, useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { ciResult, endedText, openText, titleOf } from './changeRequestView';
import { HostNotice } from './HostNotice';
import { ChangeRequestIcon, CiStateIcon } from './stateIcons';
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

/** What an open one came to, or how it ended. The result has an icon, the rest only its words. */
function State({
  changeRequest,
  integration,
}: {
  readonly changeRequest: ChangeRequest;
  readonly integration: string | undefined;
}) {
  const { i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { state, draft, ci } = changeRequest;
  if (state === 'open' && ci) {
    const result = ciResult(ci.result);

    return (
      <span className="flex min-w-0 items-center gap-1.5 pl-6.5 text-body-sm text-content-primary @lg:shrink-0 @lg:pl-0">
        <CiStateIcon state={ci.result} />
        {say(draft ? message('git.changeRequests.draftWithResult', { result }) : result)}
      </span>
    );
  }

  // Its icon says open already.
  return state === 'open' && !draft ? null : (
    <span className="pl-6.5 text-body-sm text-content-secondary @lg:shrink-0 @lg:pl-0">
      {say(
        state === 'open'
          ? openText(changeRequest)
          : endedText(changeRequest, integration, now, i18n.language),
      )}
    </span>
  );
}

/** The pull requests of the Specification's branch, newest first; each leads to its checks. */
export function PullRequestsSection({
  specId,
  collection,
  pullRequests: { provider, changeRequests, integration, readAt, failure, refresh, refreshing },
}: {
  readonly specId: string;
  readonly collection: 'current' | 'archive';
  readonly pullRequests: PullRequests;
}) {
  return (
    <>
      <PullRequestsHeading provider={provider} />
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
        <ul className="@container -mt-1 -mb-1.5 grid min-w-0 divide-y divide-divider">
          {changeRequests.map((changeRequest) => (
            <li key={changeRequest.number} className="min-w-0">
              <Link
                to="/specs/$specId/ci"
                params={{ specId }}
                search={{ collection, number: changeRequest.number }}
                className="-mx-2 flex min-h-9 min-w-0 items-center gap-2 rounded-control-inline px-2 py-2 text-body-md outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring @lg:py-1.5 pointer-coarse:min-h-11"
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
                  <State changeRequest={changeRequest} integration={integration} />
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
