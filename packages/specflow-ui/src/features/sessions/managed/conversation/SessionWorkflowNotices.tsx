import { useUiModules } from '../../../../app/ui-modules/UiModulesProvider';
import {
  sessionWorkflowNotices,
  type SessionWorkflowHistoryContext,
  type SessionWorkflowNoticeContext,
} from '../../extensions/sessionWorkflowNotices';
import { ComposerNotice } from './ComposerNotice';

/**
 * The notices other features contribute about the workflow step a Session was made for, each on the
 * Composer's notice surface; a notice that renders nothing leaves no empty band.
 */
export function SessionWorkflowNotices(context: SessionWorkflowNoticeContext) {
  const notices = useUiModules().get(sessionWorkflowNotices);

  return (
    <>
      {notices.map(({ id, Component }) => (
        <ComposerNotice key={id} className="empty:hidden">
          <Component {...context} />
        </ComposerNotice>
      ))}
    </>
  );
}

/**
 * What the workflow says of one ended attempt of the Session, flat in the transcript at the end of
 * the Turn that finished it (no elevation, it scrolls with the conversation); nothing, and no empty
 * band, when a contribution has nothing to say there.
 */
export function SessionWorkflowHistoryEntries(context: SessionWorkflowHistoryContext) {
  const notices = useUiModules().get(sessionWorkflowNotices);

  return (
    <>
      {notices.map(({ id, HistoryEntry }) =>
        HistoryEntry ? (
          <div
            key={id}
            data-workflow-history-entry={context.attemptId}
            className="min-w-0 rounded-composite border border-divider empty:hidden"
          >
            <HistoryEntry {...context} />
          </div>
        ) : null,
      )}
    </>
  );
}
