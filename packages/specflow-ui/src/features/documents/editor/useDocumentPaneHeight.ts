import { useWorkspaceLayout } from '@nevo/ui';
import { stackedStageScreenClassName } from '../../../shared/agent-html/AgentHtmlStage';
import { documentKindOf, documentViewOf } from '../content-kinds/documentContentKinds';
import { useDocumentEditor } from './DocumentEditorProvider';

/** The height of the pane around the editor: a page scrolls inside itself, also on a phone. */
export function useDocumentPaneHeight(): string {
  const session = useDocumentEditor();
  const { mode } = useWorkspaceLayout();
  const page =
    session !== null && documentViewOf(documentKindOf(session.document), session) === 'page';

  return page && mode === 'stacked' ? stackedStageScreenClassName : 'h-full';
}
