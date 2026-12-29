import { Button, Skeleton } from '@nevo/ui';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useMessage } from '../../../i18n/message';
import { OpenPullRequestLine, RepositoryLine } from './CurrentPullRequest';
import { useLeftToIntegrate, type CheckoutOperation } from './useLeftToIntegrate';

interface FinishedWorkProps {
  readonly specId: string;
  readonly operation: CheckoutOperation;
}

/**
 * The one line of finished work about its pull request: the open one, or why a new one cannot be
 * created yet. Creating one is among the actions ({@link CloseAfterIntegration}).
 */
export function LeftToIntegrateLine({ specId, operation }: FinishedWorkProps) {
  const say = useMessage();
  const left = useLeftToIntegrate(specId, operation);

  switch (left.kind) {
    case 'open':
      return <OpenPullRequestLine specId={specId} pullRequest={left.pullRequest} />;
    case 'waits':
      return left.reason ? (
        <RepositoryLine specId={specId}>
          {/* The Repository page says it as a sentence. */}
          {say(left.reason).replace(/\.$/, '')}
        </RepositoryLine>
      ) : null;
    default:
      return null;
  }
}

/**
 * The actions of finished work, whose changes come before Close: creating the pull request is the
 * main one while there is something to propose, and Close is not while anything is left to integrate.
 * Until that is known their place is held, so that Close never changes or moves under the pointer; it
 * is in the page's menu meanwhile.
 */
export function CloseAfterIntegration({
  specId,
  operation,
  children,
}: FinishedWorkProps & {
  /** Close, as the main action or not. */
  readonly children: (variant: 'primary' | 'secondary') => ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  const left = useLeftToIntegrate(specId, operation);

  switch (left.kind) {
    case 'reading':
      return (
        <div aria-hidden="true" data-close-waits="">
          <Skeleton className="h-control-height-default w-44 rounded-control" />
        </div>
      );
    case 'available':
      return (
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
            {t(`git.changeRequests.create.action.${left.provider.term}`)}
          </Button>
          {children('secondary')}
        </>
      );
    default:
      return <>{children(left.kind === 'nothing' ? 'primary' : 'secondary')}</>;
  }
}
