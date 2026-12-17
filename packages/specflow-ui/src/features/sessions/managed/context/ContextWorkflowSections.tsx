import { useUiModules } from '../../../../app/ui-modules/UiModulesProvider';
import {
  sessionWorkflowNotices,
  type SessionWorkflowContextSectionProps,
} from '../../extensions/sessionWorkflowNotices';

/**
 * The Context sections the workflow's owner contributes for a Session made for a workflow step
 * (`sessionWorkflowNotices`' `ContextSection`), in contribution order after Work. A section with
 * nothing to show renders nothing.
 */
export function ContextWorkflowSections(props: SessionWorkflowContextSectionProps) {
  const contributions = useUiModules().get(sessionWorkflowNotices);

  return (
    <>
      {contributions.map(({ id, ContextSection }) =>
        ContextSection ? <ContextSection key={id} {...props} /> : null,
      )}
    </>
  );
}
