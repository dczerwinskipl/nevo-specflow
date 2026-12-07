import { useUiModules } from '../../../../app/ui-modules/UiModulesProvider';
import {
  sessionWorkflowNotices,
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
