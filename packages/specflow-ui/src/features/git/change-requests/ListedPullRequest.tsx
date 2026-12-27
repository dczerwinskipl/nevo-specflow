import { cn, hitAreaClassName, linkVariants } from '@nevo/ui';
import type { ChangeRequestOverview } from '@nevo/specflow-contracts/specs';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { useNewestChangeRequests } from '../read-model';
import { ciResult, endedText, openText } from './changeRequestView';
import { CiStateIcon } from './stateIcons';

type Newest = Extract<ChangeRequestOverview, { status: 'available' }>['specifications'][number];

/** The newest pull request of each Specification that has one, read once for the whole list. */
export function useNewestPullRequests(enabled: boolean): {
  readonly pullRequests: readonly Newest[];
  readonly refresh: () => void;
} {
  const { data, refetch } = useNewestChangeRequests({ enabled });

  return {
    // A list without a host, or that could not read it, says nothing about pull requests.
    pullRequests: enabled && data?.status === 'available' ? data.specifications : [],
    refresh: () => void (enabled && refetch()),
  };
}

/** The pull request of a Specification in a list: its number, which leads to its checks, and its state. */
export function ListedPullRequest({
  specId,
  changeRequest,
  integration,
  className,
}: Newest & {
  /** Of the link: a row that is a link itself lifts it above its own target. */
  readonly className?: string;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { number, reference, state, draft, ci } = changeRequest;
  const result = state === 'open' && !draft ? ci?.result : undefined;

  return (
    <span className="inline-flex items-center gap-x-1.5">
      <Link
        to="/specs/$specId/ci"
        params={{ specId }}
        search={{ collection: 'current', number }}
        className={cn(linkVariants(), hitAreaClassName, className)}
        aria-label={`${reference}, ${t('specification.viewCi')}`}
      >
        {reference}
      </Link>
      <span className="inline-flex items-center gap-1">
        {result ? <CiStateIcon state={result} /> : null}
        {say(
          result
            ? ciResult(result)
            : state === 'open'
              ? openText(changeRequest)
              : endedText(changeRequest, integration, now, i18n.language),
        )}
      </span>
    </span>
  );
}
