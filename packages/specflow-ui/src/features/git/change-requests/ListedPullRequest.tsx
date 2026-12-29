import { cn, hitAreaClassName, linkVariants } from '@nevo/ui';
import type { ChangeRequestOverview } from '@nevo/specflow-contracts/specs';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { useListedChangeRequests } from '../read-model';
import { openText, stateText } from './changeRequestView';
import { ChangeRequestIcon, HeadlineIcon } from './stateIcons';
import { withoutOldResult } from './useCurrentPullRequest';

type Available = Extract<ChangeRequestOverview, { status: 'available' }>;
type Listed = Available['specifications'][number] & Pick<Available, 'provider'>;

/**
 * The pull request of each Specification in the list, read once for all. One that is merged or closed
 * belongs to earlier work while there are Tasks left to do, so the list leaves it out until then.
 */
export function useListedPullRequests({
  enabled,
  areTasksDone,
}: {
  readonly enabled: boolean;
  readonly areTasksDone: (specId: string) => boolean;
}): { readonly pullRequests: readonly Listed[]; readonly refresh: () => void } {
  const { data, isError, refetch } = useListedChangeRequests({ enabled });
  // A list without a host, or that could not read it, says nothing about pull requests.
  const read = enabled && data?.status === 'available' ? data : undefined;

  return {
    pullRequests: read
      ? read.specifications
          .filter(
            ({ specId, changeRequest }) => changeRequest.state === 'open' || areTasksDone(specId),
          )
          .map((entry) => ({
            ...entry,
            provider: read.provider,
            changeRequest: withoutOldResult(
              entry.changeRequest,
              isError || read.failure !== undefined,
            ),
          }))
      : [],
    refresh: () => void (enabled && refetch()),
  };
}

/** The pull request of a Specification in a list: its number, which leads to its checks, and its state. */
export function ListedPullRequest({
  specId,
  className,
  ...pullRequest
}: Listed & {
  /** Of the link: a row that is a link itself lifts it above its own target. */
  readonly className?: string;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { changeRequest } = pullRequest;
  const { number, reference, state, draft, headline } = changeRequest;

  return (
    <span className="inline-flex min-w-0 items-start gap-x-1.5">
      <Link
        to="/specs/$specId/ci"
        params={{ specId }}
        search={{ collection: 'current', number }}
        className={cn(
          linkVariants(),
          hitAreaClassName,
          'inline-flex shrink-0 items-center gap-1 whitespace-nowrap',
          className,
        )}
        aria-label={`${reference}, ${t('specification.viewCi')}`}
      >
        <ChangeRequestIcon changeRequest={changeRequest} size="sm" className="text-current" />
        {reference}
      </Link>
      <span className="inline-flex min-w-0 items-center gap-1">
        {state === 'open' && !draft && headline ? <HeadlineIcon headline={headline} /> : null}
        {/* A draft says no more: whether it can be merged is not a question yet. */}
        {say(
          state === 'open' && draft
            ? openText(changeRequest)
            : stateText(pullRequest, now, i18n.language),
        )}
      </span>
    </span>
  );
}
