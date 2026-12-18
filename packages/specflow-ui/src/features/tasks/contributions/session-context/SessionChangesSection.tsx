import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { InformationList } from '@nevo/ui';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { productIcons } from '../../../../shared/product-icons';
import { attemptTitle, changesStack } from '../../../git';
import {
  ContextNavigationRow,
  ContextNote,
  ContextSection,
  ContextSkeletonRows,
  type SessionWorkflowContextSectionProps,
} from '../../../sessions';
import { workflowHistoryKey } from '../../execution/agent/useAttemptCommit';
import { attemptChangesIn, type CommitChangesTarget } from '../../execution/changes/commitChanges';
import { useChangesViewerOffered } from '../../execution/changes/ViewChangesAction';

/** The subjects (`taskId`, none for the Specification) the Session's attempts worked on. */
function subjectsOf(attempts: SessionWorkflowContextSectionProps['attempts']) {
  return [...new Set(attempts.map((attempt) => attempt.taskId))];
}

/**
 * The Session's committed attempts, newest first, from their subjects' histories (a commit with a
 * sha only, D13).
 */
export function sessionCommits(
  specId: string,
  attempts: SessionWorkflowContextSectionProps['attempts'],
  historyOf: (taskId: string | undefined) => WorkflowHistory | undefined,
): CommitChangesTarget[] {
  return [...attempts]
    .reverse()
    .map((attempt) =>
      attemptChangesIn(specId, historyOf(attempt.taskId), attempt.stepId, attempt.attempt),
    )
    .filter((target): target is CommitChangesTarget => target !== undefined);
}

/**
 * Session Context's "Changes" (full-session.md, "Context"): one row per committed attempt of this
 * Session, newest first ("Implementation · attempt 1", a work-in-progress commit's secondary line),
 * each opening the commit's Changes viewer, the same tab as the conversation's View changes. One
 * skeleton row while the histories load; a warning note (with the commits that could be read) when
 * a history cannot be read; omitted without a committed attempt, in the demo (no checkout) and for
 * an archived Specification (its workflow is not read).
 */
export function SessionChangesSection({
  specId,
  collection,
  attempts,
  open,
  openWorkspaceFile,
}: SessionWorkflowContextSectionProps) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const offered = useChangesViewerOffered();
  const enabled = offered && collection === 'current' && attempts.length > 0;
  const subjects = subjectsOf(attempts);
  const histories = useQueries({
    queries: subjects.map((taskId) => ({
      queryKey: workflowHistoryKey(specId, taskId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        workflowExecutionApi.history(
          taskId === undefined ? { specId } : { specId, taskId },
          signal,
        ),
      enabled,
      retry: false,
    })),
  });
  if (!enabled) {
    return null;
  }

  const title = t('git.changes.title');
  if (histories.some((history) => history.isPending)) {
    return (
      <ContextSection title={title} busy>
        <ContextSkeletonRows rows={['navigation']} />
      </ContextSection>
    );
  }

  const commits = sessionCommits(
    specId,
    attempts,
    (taskId) => histories[subjects.indexOf(taskId)]?.data,
  );
  const unreadable = histories.some((history) => history.isError);
  if (commits.length === 0 && !unreadable) {
    return null;
  }

  return (
    <ContextSection title={title}>
      {unreadable && <ContextNote kind="warning">{t('git.changes.sessionUnreadable')}</ContextNote>}
      {commits.length > 0 && (
        <InformationList>
          {commits.map((target) => (
            <ContextNavigationRow
              key={target.source.sha}
              icon={productIcons.commit}
              label={attemptTitle(target.identity)}
              {...(target.identity.workInProgress
                ? { secondary: t('git.changes.workInProgress') }
                : {})}
              onClick={() =>
                void open(changesStack, {
                  ...target,
                  ...(openWorkspaceFile ? { onOpenCurrentVersion: openWorkspaceFile } : {}),
                })
              }
            />
          ))}
        </InformationList>
      )}
    </ContextSection>
  );
}
