import {
  AppContent,
  AppWorkspaceBody,
  Typography,
  WorkspaceHeaderIdentity,
  defineSecondaryStack,
  type SecondaryScreenProps,
} from '@nevo/ui';
import { translateNow } from '../../../i18n/message';
import { DocumentReadingColumns } from '../../../shared/document-reading/DocumentReadingColumns';
import { DocumentContent } from './DocumentContent';

interface DocumentReadingRoot {
  /** The documents scope: a Specification's id or a Task's `taskDocumentScope`. */
  readonly scope: string;
  readonly documentId: string;
  /** The document's file name, the screen's title. */
  readonly name: string;
}

interface DocumentReadingPages {
  document: Record<never, never>;
}

function DocumentReadingHeader({
  data,
}: SecondaryScreenProps<DocumentReadingRoot, DocumentReadingPages['document']>) {
  return <WorkspaceHeaderIdentity as="h2" headingLevel={2} title={data.name} />;
}

function DocumentReadingName({
  data,
}: SecondaryScreenProps<DocumentReadingRoot, DocumentReadingPages['document']>) {
  return (
    <Typography as="h2" variant="title-sm" className="min-w-0 truncate text-content-primary">
      {data.name}
    </Typography>
  );
}

function DocumentReadingScreen({
  data,
}: SecondaryScreenProps<DocumentReadingRoot, DocumentReadingPages['document']>) {
  return (
    <AppContent className="w-full" data-document-reading="">
      <AppWorkspaceBody scroll="area">
        <DocumentReadingColumns
          text={<DocumentContent specId={data.scope} documentId={data.documentId} />}
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}

/**
 * A registered document to read, opened with `navTo` over another screen (an agent's result in its
 * Session). It reads the document itself, so it opens on every page; `taskDocumentStack` edits one
 * and works only below a `TaskDocumentEditorHost`.
 */
export const documentReadingStack = defineSecondaryStack<
  DocumentReadingRoot,
  DocumentReadingRoot,
  DocumentReadingPages
>({
  id: 'document-reading',
  initial: 'document',
  instanceId: ({ scope, documentId }) => `${scope}:${documentId}`,
  tabLabel: ({ name }) => name,
  useData: (root) => ({ status: 'ready', data: root }),
  screens: {
    document: {
      get title() {
        return translateNow('specification.documentPreviewTitle');
      },
      header: DocumentReadingHeader,
      // Beside a Session the pushed screen has no header of its own: the file's name goes with Back.
      detailHeader: DocumentReadingName,
      component: DocumentReadingScreen,
    },
  },
});
