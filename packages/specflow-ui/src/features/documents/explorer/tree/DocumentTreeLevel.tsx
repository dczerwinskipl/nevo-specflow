import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import type { DocumentRelation } from '@nevo/specflow-contracts/workflow';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { treeHintClassName, treeNodeClassName, treeRowClassName } from '@nevo/ui';
import { TreeDocumentRow, TreeFolderRow, TreeLevel } from '../../../../shared/document-tree';
import {
  declaredTypeIcon,
  documentRowGlyph,
  documentTrailingLabel,
} from '../../catalogue/documentTypePolicy';
import { documentStateLabel } from '../../workflow/documentState';
import { useDocumentStateRow } from '../../workflow/useDocumentStateRow';
import type { DocumentTreeIndex, TreeRows } from './documentTreePolicy';
import type { InlineEntry } from '../inline-entry/inlineEntry';

const lastSegment = (path: string) => path.split('/').at(-1) ?? path;

/** Everything a level (and the levels below it) needs to draw rows; no state of its own. */
export interface DocumentTreeLevelContext {
  /** The tree grouped by level, built once per tree change. */
  index: DocumentTreeIndex<TreeRows>;
  /** Type titles for the trailing labels (ids while it is unavailable). */
  catalogue?: ArchetypeCatalogue;
  /** How the Specification's workflow uses each document now, by document id. */
  relations?: ReadonlyMap<string, DocumentRelation>;
  /** The open document. */
  active?: string;
  /** An operation is in flight or its outcome is unknown. */
  locked: boolean;
  /** Folders with content that the user collapsed. */
  closed: readonly string[];
  /** A filter is active: every folder that holds a match is shown open. */
  expandAll?: boolean;
  /**
   * The whole tree's main folder has no folders. Decided on the unfiltered tree, so a filter that
   * leaves no folder does not move the files sideways.
   */
  flatRoot?: boolean;
  /** Empty folders the user opened. */
  openedEmpty: readonly string[];
  entry?: InlineEntry;
  /** `flat`: the entry is in a level without folders (no offset to a folder icon column). */
  renderEntry: (entry: InlineEntry, flat?: boolean) => ReactNode;
  renderMenu: (kind: 'document' | 'folder', path: string, id?: string) => ReactNode;
  register: (key: string) => (node: HTMLButtonElement | null) => void;
  hintId: (path: string) => string;
  onToggleFolder: (path: string, empty: boolean) => void;
  onOpen: (id: string) => void;
}

/** One level of the tree: the entry being created here, its folders, then its documents. */
export function DocumentTreeLevel({
  context,
  parent,
  top,
  labelledBy,
}: {
  context: DocumentTreeLevelContext;
  parent: string;
  top: boolean;
  /** The top level's list is named by the tree's root header. */
  labelledBy?: string;
}): ReactNode {
  const { t } = useTranslation();
  const stateRow = useDocumentStateRow('inspect');
  const { index, entry } = context;
  const creatingIn = (path: string) =>
    Boolean(entry && !entry.rename && entry.parent.toLowerCase() === path.toLowerCase());
  const { folders, documents } = index.level(parent);
  const showEntry = creatingIn(parent);
  if (!folders.length && !documents.length && !showEntry) {
    return null;
  }

  // A top level without folders is a flat list: its files have no folder icon column to line up
  // with, so they start at the row edge instead of looking nested.
  const flat =
    top && (context.flatRoot ?? !folders.length) && !(showEntry && entry?.kind === 'folder');
  // The specification's main file (the protected overview) leads its level, before the folders.
  const main = documents.filter((doc) => !doc.dangling && doc.protected);
  const rest = main.length ? documents.filter((doc) => !main.includes(doc)) : documents;
  const documentRow = (doc: (typeof documents)[number]) => {
    const label = doc.dangling ? undefined : documentTrailingLabel(doc, context.catalogue);
    const type = label?.kind === 'type' ? label.text : undefined;
    const lead = !doc.dangling && doc.protected;
    const state = doc.dangling
      ? undefined
      : stateRow(
          documentStateLabel(doc.contentState, context.relations?.get(doc.id), {
            stepOnScreen: false,
          }),
        );

    return (
      <TreeDocumentRow
        key={doc.id}
        focusKey={'doc:' + doc.id}
        name={lastSegment(doc.path)}
        glyph={
          doc.dangling
            ? undefined
            : documentRowGlyph(doc, declaredTypeIcon(context.catalogue, doc.type))
        }
        lead={lead}
        glyphMark={state?.glyphMark}
        // A dangling entry (the registry lists a file that is not on disk) keeps its place.
        state={
          doc.dangling ? { text: t('documents.tree.fileMissing'), attention: true } : state?.state
        }
        // The type is in the tooltip ("Type: UX", as the row menu says it) and read with the name.
        details={[
          ...(!doc.dangling && doc.authoring?.state === 'draft'
            ? [t('documents.authoring.draftDescription')]
            : []),
          ...(type ? [t('documents.tree.typeOf', { type })] : []),
          ...(lead ? [t('documents.tree.mainNote')] : []),
          ...(state?.details ?? []),
        ]}
        spokenDetail={[
          type,
          !doc.dangling && doc.authoring?.state === 'draft'
            ? t('documents.authoring.draftDescription')
            : undefined,
        ]
          .filter(Boolean)
          .join(' · ')}
        current={context.active !== undefined && context.active === doc.id}
        disabled={context.locked}
        buttonRef={context.register('doc:' + doc.id)}
        editor={entry?.rename?.id === doc.id ? context.renderEntry(entry, flat) : undefined}
        menu={context.renderMenu('document', doc.path, doc.id)}
        onOpen={() => context.onOpen(doc.id)}
      />
    );
  };

  return (
    <TreeLevel top={top} flat={flat} labelledBy={labelledBy}>
      {main.map(documentRow)}
      {showEntry && entry && (
        <li key={entry.key} className={treeNodeClassName}>
          <div className={treeRowClassName}>{context.renderEntry(entry, flat)}</div>
        </li>
      )}
      {folders.map((folder) => {
        const level = index.level(folder.path);
        // An empty folder is an ordinary folder row; it opens (with a quiet hint) only on request.
        const empty = !level.folders.length && !level.documents.length && !creatingIn(folder.path);
        const expanded = empty
          ? context.openedEmpty.includes(folder.path)
          : context.expandAll === true || !context.closed.includes(folder.path);
        const renaming = entry?.kind === 'folder' && entry.rename?.path === folder.path;

        return (
          <TreeFolderRow
            key={folder.path}
            name={lastSegment(folder.path)}
            expanded={expanded}
            describedBy={empty && expanded ? context.hintId(folder.path) : undefined}
            buttonRef={context.register('folder:' + folder.path)}
            editor={renaming && entry ? context.renderEntry(entry) : undefined}
            menu={context.renderMenu('folder', folder.path)}
            onToggle={() => context.onToggleFolder(folder.path, empty)}
          >
            {expanded && !empty && (
              <DocumentTreeLevel context={context} parent={folder.path} top={false} />
            )}
            {expanded && empty && (
              <p id={context.hintId(folder.path)} className={treeHintClassName}>
                {t('documents.tree.emptyFolder')}
              </p>
            )}
          </TreeFolderRow>
        );
      })}
      {rest.map(documentRow)}
    </TreeLevel>
  );
}
