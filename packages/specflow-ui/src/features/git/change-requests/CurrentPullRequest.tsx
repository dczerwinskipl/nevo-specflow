import { Icon, Skeleton, cn, hitAreaClassName } from '@nevo/ui';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useMessage } from '../../../i18n/message';
import { textActionClassName } from '../../../shared/actions';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { useChangeRequests } from '../read-model';
import { ciResult, openText, stateText } from './changeRequestView';
import { useCurrentPullRequest, type CurrentPullRequest } from './useCurrentPullRequest';

/** `#82 · CI running`, the way to its checks. */
function PullRequestLink({
  specId,
  pullRequest,
  before,
  isCiOnly = false,
  className,
  chevronClassName,
}: {
  readonly specId: string;
  readonly pullRequest: CurrentPullRequest;
  readonly before?: ReactNode;
  /** The result of CI and not whether it can be merged. */
  readonly isCiOnly?: boolean;
  readonly className: string;
  readonly chevronClassName?: string;
}) {
  const { i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const collection = useApplicationCollection();
  const { changeRequest } = pullRequest;
  const text =
    isCiOnly && changeRequest.state === 'open'
      ? changeRequest.ci
        ? ciResult(changeRequest.ci.result)
        : openText(changeRequest)
      : stateText(pullRequest, now, i18n.language);

  return (
    <Link
      to="/specs/$specId/ci"
      params={{ specId }}
      search={{ collection, number: changeRequest.number }}
      className={cn(className, 'inline-flex w-fit max-w-full items-center gap-1')}
      data-current-pull-request={changeRequest.number}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {before}
        {changeRequest.reference} · {say(text)}
      </span>
      <Icon
        name="chevron-right"
        size="sm"
        aria-hidden="true"
        className={cn('shrink-0', chevronClassName)}
      />
    </Link>
  );
}

/**
 * The Specification's pull request among the facts of its Repository block: label and value for a
 * description list. It is the one reader of the Overview that follows the checks.
 */
export function PullRequestFact({
  specId,
  isCiOnly = false,
}: {
  readonly specId: string;
  /** The branch has commits it leaves out: "Ready to merge" would be about the older ones alone. */
  readonly isCiOnly?: boolean;
}) {
  const { t } = useTranslation();
  const pullRequest = useCurrentPullRequest(specId, { enabled: true, follow: true });
  if (!pullRequest) {
    return null;
  }

  return pullRequest === 'reading' ? (
    // Keeps the place of the row, and the width of the labels, until it is known whether there is one.
    <>
      <dt className="flex h-[1lh] items-center" aria-hidden="true">
        <Skeleton className="flex h-3.5 items-center">
          <span className="invisible">{t('git.changeRequests.one.pull-request')}</span>
        </Skeleton>
      </dt>
      <dd className="m-0 flex h-[1lh] items-center" aria-hidden="true">
        <Skeleton className="h-3.5 w-28" />
      </dd>
    </>
  ) : (
    <>
      <dt className="text-content-secondary">
        {t(`git.changeRequests.one.${pullRequest.provider.term}`)}
      </dt>
      <dd className="m-0 min-w-0">
        <PullRequestLink
          specId={specId}
          pullRequest={pullRequest}
          isCiOnly={isCiOnly}
          className={textActionClassName}
        />
      </dd>
    </>
  );
}

/** The one line of Now about the pull request: neutral, as Now has a status and a primary action. */
const nowLineClassName = `${hitAreaClassName} rounded-control-inline font-medium text-content-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring`;

/** "Pull request #82 · CI running ›", the way to its checks. */
function OpenPullRequestLine({
  specId,
  pullRequest,
}: {
  readonly specId: string;
  readonly pullRequest: CurrentPullRequest;
}) {
  const { t } = useTranslation();

  return (
    <p className="flex text-body-sm">
      <PullRequestLink
        specId={specId}
        pullRequest={pullRequest}
        before={`${t(`git.changeRequests.one.${pullRequest.provider.term}`)} `}
        className={nowLineClassName}
        chevronClassName="text-content-muted"
      />
    </p>
  );
}

/** The way to the dialog of a new pull request on the Branch page. */
function CreateLine({
  specId,
  children,
}: {
  readonly specId: string;
  readonly children: ReactNode;
}) {
  const collection = useApplicationCollection();

  return (
    <p className="flex text-body-sm">
      <Link
        to="/specs/$specId/repository"
        params={{ specId }}
        search={{ collection }}
        state={{ specflowCreateChangeRequest: true }}
        className={cn(nowLineClassName, 'inline-flex w-fit max-w-full items-center gap-1')}
        data-create-pull-request=""
      >
        <span className="min-w-0">{children}</span>
        <Icon
          name="chevron-right"
          size="sm"
          aria-hidden="true"
          className="shrink-0 text-content-muted"
        />
      </Link>
    </p>
  );
}

/**
 * The pull request in Now once the Tasks are finished, while the workflow has steps left: the open
 * one, or the way to create one where there is something to propose. A merged or closed one asks for
 * nothing here, and neither does what a new one waits for: Now is then about the next step.
 */
export function PullRequestInNow({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const { data } = useChangeRequests(specId);
  // The Repository block of the same screen follows the checks.
  const pullRequest = useCurrentPullRequest(specId, { enabled: true });
  if (pullRequest === 'reading') {
    return (
      <div className="flex h-[1lh] items-center text-body-sm" aria-hidden="true">
        <Skeleton className="h-3.5 w-48" />
      </div>
    );
  }

  if (data?.status === 'available' && data.create === 'available') {
    return (
      <CreateLine specId={specId}>
        {t(`git.changeRequests.create.action.${data.provider.term}`)}
      </CreateLine>
    );
  }

  return pullRequest?.changeRequest.state === 'open' ? (
    <OpenPullRequestLine specId={specId} pullRequest={pullRequest} />
  ) : null;
}
