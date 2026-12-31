import { useTranslation } from 'react-i18next';
import type { Message } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { ciResult, openText, stateText } from '../../change-requests/changeRequestView';
import type { CurrentPullRequest } from '../../change-requests/useCurrentPullRequest';
import { useCheckoutGitState } from '../../read-model';
import { useRemoteRead } from '../../remote/queries';
import { modelOf } from '../model/model';
import { openStateText } from '../model/pulls';
import { useCheckoutFiles } from './useCheckoutFiles';

/**
 * How the pull request of a Specification stands, for a place that names it in one line. Only one that
 * the host calls ready takes more than the host's word: then the branch is read against its remote. Until
 * that is there it is the result of CI.
 */
export function usePullStateText(
  specId: string,
  { changeRequest, provider, integration, can }: CurrentPullRequest,
): Message {
  const { i18n } = useTranslation();
  const now = useNow();
  const isReady = changeRequest.state === 'open' && changeRequest.headline === 'ready';
  const { closing, closedAt } = useSpecificationWorkspace(specId).data ?? {};
  const remote = useRemoteRead(specId, { enabled: isReady });
  const git = useCheckoutGitState(specId, { onlyDuringOperation: true, enabled: isReady });
  const files = useCheckoutFiles(specId, git);
  if (!isReady) {
    return stateText({ changeRequest, provider, integration }, now, i18n.language);
  }

  if (can === undefined || !remote.isFetched || files.isUnread) {
    return changeRequest.ci ? ciResult(changeRequest.ci.result) : openText(changeRequest);
  }

  const model = modelOf({
    ref: specId,
    git: git.state,
    areFilesRead: git.state !== undefined && !files.isFailed && !git.isAwaited,
    worktree: files.files,
    remote: remote.data,
    isRemoteRead: !remote.isError,
    status: undefined,
    comparison: undefined,
    isComparing: false,
    requests: undefined,
    arePullsRead: true,
    incoming: undefined,
    own: undefined,
  });

  return openStateText(model, changeRequest, {
    list: { provider, can },
    isClosing: (closing ?? closedAt) !== undefined,
    now,
    locale: i18n.language,
  });
}
