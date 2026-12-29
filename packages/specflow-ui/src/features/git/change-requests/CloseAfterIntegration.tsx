import { Button, Skeleton } from '@nevo/ui';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useChangeRequests } from '../read-model';
import { createsAfter } from './changeRequestView';
import { useCurrentPullRequest } from './useCurrentPullRequest';

/**
 * The actions of finished work, whose changes come before Close: creating the pull request is the
 * main one while there is something to propose, and Close is not while anything is left to integrate.
 * Without a Git host, or when it cannot be asked, Close is the main one. An unfinished Git operation
 * hides what is left, so Close is not. Until that is known their place is held, so that Close never
 * changes or moves under the pointer; it is in the page's menu meanwhile. A known open pull request
 * needs no answer.
 */
export function CloseAfterIntegration({
  specId,
  checkout,
  children,
}: {
  readonly specId: string;
  /** Whether a Git operation is unfinished there; absent: none is. */
  readonly checkout: 'reading' | 'operation' | undefined;
  /** Close, as the main action or not. */
  readonly children: (variant: 'primary' | 'secondary') => ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  const { data, isLoading } = useChangeRequests(specId);
  const current = useCurrentPullRequest(specId, { enabled: true });
  const isOpen =
    current !== undefined && current !== 'reading' && current.changeRequest.state === 'open';
  const answer = data?.status === 'available' ? data : undefined;
  const canCreate = answer?.create === 'available';
  const isLeft = isOpen || createsAfter(answer?.create) !== undefined || checkout === 'operation';
  if (!canCreate && !isLeft && (isLoading || checkout === 'reading')) {
    return (
      <div aria-hidden="true" data-close-waits="">
        <Skeleton className="h-control-height-default w-44 rounded-control" />
      </div>
    );
  }

  return canCreate ? (
    <>
      <Button
        onClick={() =>
          void navigate({
            to: '/specs/$specId/repository',
            params: { specId },
            search: { collection },
            state: { specflowCreateChangeRequest: true },
          })
        }
      >
        {t(`git.changeRequests.create.action.${answer.provider.term}`)}
      </Button>
      {children('secondary')}
    </>
  ) : (
    <>{children(isLeft ? 'secondary' : 'primary')}</>
  );
}
