import type {
  ActionReason,
  DocumentAttemptCommit,
  DocumentContent,
} from '@nevo/specflow-contracts/documents';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DialogDismiss,
} from '@nevo/ui';
import { useAppServices } from '../../../app/useAppServices';
import { useAnnouncer } from '../../../shared/a11y/useAnnouncer';
import { apiErrorCode } from '../../../shared/http/apiErrorCode';
import { downloadDocument } from '../content/DocumentFileViews';
import { documentKeys } from '../read-model/queries';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { documentDraftKey, draftFor, isDraftDirty, type DocumentDraft } from './documentDraftStore';
import { useDocumentDraft, useDocumentDraftStore } from './DocumentDraftProvider';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { DocumentPathDialog } from './DocumentPathDialog';
import { hasTextDraft, kindIdOf } from '../content-kinds/kindId';
import {
  documentOutline,
  type DocumentOutlineData,
  type OutlineNavigator,
} from '../../../shared/document-reading/outlineData';
import { DocumentOutlineSheet } from '../../../shared/document-reading/DocumentOutlineSheet';
import { regionHeading } from '../outline/regionHeading';
import type { DocumentGuidance } from '../catalogue/documentTypePolicy';
import { DocumentGuidanceSheet } from '../guidance/DocumentGuidance';
import type { ScrollAnchor } from './documentScrollAnchor';
import { useDocumentSave, type DocumentSaveOwner } from './useDocumentSave';
import { useEditorFocus } from './useEditorFocus';
import {
  setWrapLines,
  useWrapLinesPreference,
  wrapLinesFor,
  type PaneClass,
} from './wrapLinesPreference';
import { copyText } from '../../../shared/clipboard/copyText';

/**
 * One owner of the open document's edit session (draft, save, discard guard). The workspace
 * header carries its actions and the pane renders its content, so the document has one header
 * and one source of truth for dirty/saving state, whichever pane or stack renders it.
 */
export interface DocumentEditorSession {
  specId: string;
  document: DocumentContent;
  draft: DocumentDraft;
  dirty: boolean;
  saving: boolean;
  saveError?: unknown;
  setDraft: (change: Partial<DocumentDraft>) => void;
  toggleEditing: () => void;
  save: (options?: { restoreFocus?: boolean }) => Promise<boolean>;
  /** Asks to discard unsaved edits; clean drafts need no confirmation. */
  requestDiscard: () => void;
  /**
   * Why the document opens read-only (design order: archived, Git policy, branch, commit, not
   * editable, not implemented); undefined when it can be edited. No Edit is offered then.
   */
  readOnlyReason?: ActionReason;
  /**
   * The agent attempt whose commit holds this document (`readOnlyReason` `attempt-commit`): the
   * editor says so with Retry commit instead of the read-only line.
   */
  attemptCommit?: DocumentAttemptCommit;
  /** A save whose write did not finish (`DOCUMENT_RECOVERY_REQUIRED`): locked until resumed. */
  locked: boolean;
  /** Save would only repeat a refusal (conflict not resolved, read-only, locked). */
  saveBlocked: boolean;
  /** Resumes that save (same operation id and content). */
  resume: () => void;
  /** Conflict: puts the user's text on the clipboard and loads the version on disk as the base. */
  copyMine: () => void;
  /** Conflict: asks to discard the draft and load the version on disk. */
  requestLoadDisk: () => void;
  /** An image is shown at its actual size instead of fitted to the area. */
  actualSize: boolean;
  toggleActualSize: () => void;
  /** HTML is shown as its source instead of the page it is. */
  sourceShown: boolean;
  toggleSource: () => void;
  /** Downloads the document's bytes (images and files that cannot be shown). */
  download: () => void;
  /** Opens the dialog with the document's full path (header overflow action). */
  showPath: () => void;
  editorRoot: MutableRefObject<HTMLDivElement | null>;
  focusEditor: () => void;
  /** Moves focus into the current content (source editor or preview) after a mode change. */
  focusContent: () => void;
  /** The shared reading position of this document for the visit (source and preview). */
  anchor?: ScrollAnchor;
  rememberAnchor: (anchor: ScrollAnchor) => void;
  /** The mounted content view registers a synchronous reader of its current position. */
  anchorReader: MutableRefObject<(() => ScrollAnchor | undefined) | null>;
  /** Headings and properties of the text, parsed once per change. */
  outline: DocumentOutlineData;
  /** The mounted preview registers how to scroll to a heading and which one the reader is at. */
  outlineNavigator: MutableRefObject<OutlineNavigator | null>;
  /** The preview reports whether its panel shows the contents in a column (undefined: no preview). */
  reportColumnShown: (shown: boolean | undefined) => void;
  /**
   * The contents can be opened as a sheet: previewing markdown with at least two headings in a panel
   * that has no contents column. The header icon and the menu item exist exactly then.
   */
  outlineAvailable: boolean;
  outlineOpen: boolean;
  openOutline: () => void;
  /** How to write a document of this type (registered documents of a described type only). */
  guidance?: DocumentGuidance;
  /**
   * The content reports the room its panel has for the guidance column: `beside` the contents
   * column, `shared` with it (one slot for one of the two), or none (undefined: it opens as a sheet).
   */
  reportGuidanceRoom: (room: GuidanceRoom | undefined) => void;
  /** Where the guidance is shown now: beside the content, as a sheet, or not at all. */
  guidanceShown?: 'column' | 'sheet';
  /** Shows or hides the guidance: the column (kept per document for the visit) or the sheet. */
  toggleGuidance: () => void;
  /** The preview shows its contents column (false: the shared slot holds the guidance or nothing). */
  contentsColumnShown: boolean;
  /**
   * Only while the contents column and the guidance share one slot (and the document has a
   * contents column): the contents toggle of the header (pressed while the column is shown).
   */
  contentsToggle?: { pressed: boolean; toggle: () => void };
  /**
   * The mounted source editor reports the class of its pane (`undefined`: no source editor shown).
   * Wrapping is a choice per pane class, kept in this browser.
   */
  reportSourcePane: (pane: PaneClass | undefined) => void;
  /** Only while the source editor is shown: whether it wraps long lines, and the toggle. */
  wrapLines?: { checked: boolean; toggle: () => void };
}

/** The room of a panel for the guidance column (see `reportGuidanceRoom`). */
export type GuidanceRoom = 'beside' | 'shared';

const Context = createContext<DocumentEditorSession | null>(null);
const SaveOwnerContext = createContext<DocumentSaveOwner | null>(null);

/** One workspace-scoped save owner, available even while no document is shown. */
export function useDocumentSaveOwner(): DocumentSaveOwner {
  const owner = useContext(SaveOwnerContext);
  if (!owner) {
    throw new Error('Document save owner missing');
  }

  return owner;
}

/** The edit session of the document on screen, if it is loaded. */
export function useDocumentEditor() {
  return useContext(Context);
}

/**
 * The session of one document: the shown document's, or null for any other (a tab that is not
 * on screen has a draft in the store but no mounted session).
 */
export function useDocumentSession(documentId: string): DocumentEditorSession | null {
  const session = useContext(Context);

  return session?.document.id === documentId ? session : null;
}

export function DocumentEditorProvider({
  specId,
  document,
  readOnlyReason,
  attemptCommit,
  guidance,
  onSaved,
  children,
}: {
  specId: string;
  /** Undefined while the document is loading or unavailable. */
  document?: DocumentContent;
  /** Why the document cannot be edited (from the tree and the record); undefined when it can. */
  readOnlyReason?: ActionReason;
  /** The agent attempt whose commit holds the document, when `readOnlyReason` is `attempt-commit`. */
  attemptCommit?: DocumentAttemptCommit;
  /** The writing guidance of the document's type, when the catalogue has it. */
  guidance?: DocumentGuidance;
  /** After a save of a document of this scope (an owner refreshes what reads the document). */
  onSaved?: (documentId: string) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const store = useDocumentDraftStore();
  const cache = useQueryClient();
  const { documentApi } = useAppServices();
  const { announce, region } = useAnnouncer();
  // Images shown at their actual size (by document); fitted to the area otherwise.
  const [actualSizeOf, setActualSizeOf] = useState<readonly string[]>([]);
  // HTML shown as its source (by document); as a page otherwise.
  const [sourceOf, setSourceOf] = useState<readonly string[]>([]);
  // The document whose "Load the version on disk" question is open.
  const [loadDiskFor, setLoadDiskFor] = useState<string>();
  const anchorReader = useRef<(() => ScrollAnchor | undefined) | null>(null);
  const focusAfterDiscard = useRef(false);
  const [guardFor, setGuardFor] = useState<string>();
  const [pathOpen, setPathOpen] = useState(false);
  const outlineNavigator = useRef<OutlineNavigator | null>(null);
  // Reported by the mounted preview, which alone can measure its panel: an exception to deriving
  // state in the owner, kept as one boolean the header reads.
  const [columnShown, setColumnShown] = useState<boolean>();
  // The document the contents sheet was opened for; the sheet is open only while that still holds.
  const [openedFor, setOpenedFor] = useState<string>();
  // The heading the reader was at when the sheet opened: measured once, at that moment.
  const [outlineActive, setOutlineActive] = useState<number>();
  const documentId = document?.id ?? '';
  const key = documentDraftKey(specId, documentId);
  const stored = useDocumentDraft(specId, documentId);
  // Images and files that cannot be shown have no text: a view-only draft that is never stored.
  const textDocument = document ? hasTextDraft(document) : false;
  const draft = (textDocument ? stored : undefined) ?? (document ? draftFor(document) : undefined);
  // Event-time reads of the committed document/draft; never used for the identity of a save result.
  const shown = useRef({ specId, key, document, draft });
  useLayoutEffect(() => {
    shown.current = { specId, key, document, draft };
  });
  // Closing unmounts the view without a scroll: read the position first, as the mode toggle does.
  // The last scroll-time anchor misses lines the editor re-measured since. React runs this layout
  // cleanup before the children's (which clear the reader) and before it removes the DOM, so the
  // reader is still set and the view can still be measured.
  useLayoutEffect(
    () => () => {
      const { specId: openSpec, document: open } = shown.current;
      const position = anchorReader.current?.();
      if (open && position) {
        store.setAnchor(openSpec, open.id, position);
      }
    },
    [store],
  );
  const markdown = kindIdOf(document?.path) === 'markdown';
  const content = draft?.content ?? '';
  const outline = useMemo(() => documentOutline(content, markdown), [content, markdown]);
  const outlineAvailable =
    markdown && draft?.editing === false && columnShown === false && outline.headings.length > 0;
  const outlineOpen = openedFor !== undefined && openedFor === documentId && outlineAvailable;
  // Editing, a wide panel or another document ends the question, so coming back never reopens it.
  if (openedFor !== undefined && !outlineOpen) {
    setOpenedFor(undefined);
  }

  const outlineOpener = useRef<HTMLElement | null>(null);
  const openOutline = useCallback(() => {
    outlineOpener.current =
      globalThis.document.activeElement instanceof HTMLElement
        ? globalThis.document.activeElement
        : null;
    setOutlineActive(outlineNavigator.current?.activeLine());
    setOpenedFor(documentId);
  }, [documentId]);
  // The guidance column is a choice per document, kept for the visit (switching tabs and modes keeps
  // it); the sheet is a moment, like the contents sheet.
  const [guidanceColumnIds, setGuidanceColumnIds] = useState<readonly string[]>([]);
  const [guidanceSheetFor, setGuidanceSheetFor] = useState<string>();
  // Reported by the mounted content, which alone can measure its panel.
  const [guidanceRoom, setGuidanceRoom] = useState<GuidanceRoom>();
  const guidanceInColumn = guidanceRoom !== undefined;
  // Documents whose contents column the reader closed in the shared slot, for the visit.
  const [contentsHiddenIds, setContentsHiddenIds] = useState<readonly string[]>([]);
  const guidanceShown: 'column' | 'sheet' | undefined = !guidance
    ? undefined
    : guidanceInColumn
      ? guidanceColumnIds.includes(documentId)
        ? 'column'
        : undefined
      : guidanceSheetFor !== undefined && guidanceSheetFor === documentId
        ? 'sheet'
        : undefined;
  // A wider panel, another document or no guidance ends the sheet, so it never reopens by itself.
  if (guidanceSheetFor !== undefined && guidanceShown !== 'sheet') {
    setGuidanceSheetFor(undefined);
  }

  // Between the contents threshold and the room for two columns, one slot serves the contents or
  // the guidance: showing one hides the other, and each can be closed.
  const sharedSlot = guidanceRoom === 'shared';
  const hasContentsColumn = outline.headings.length > 0 || outline.properties !== undefined;
  const contentsColumnShown =
    !sharedSlot || (guidanceShown !== 'column' && !contentsHiddenIds.includes(documentId));
  const toggleContentsColumn = useCallback(() => {
    if (contentsColumnShown) {
      setContentsHiddenIds((ids) => [...ids, documentId]);

      return;
    }

    setContentsHiddenIds((ids) => ids.filter((id) => id !== documentId));
    setGuidanceColumnIds((ids) => ids.filter((id) => id !== documentId));
  }, [contentsColumnShown, documentId]);
  const contentsToggle = useMemo(
    () =>
      sharedSlot && hasContentsColumn && markdown && draft?.editing === false
        ? { pressed: contentsColumnShown, toggle: toggleContentsColumn }
        : undefined,
    [
      sharedSlot,
      hasContentsColumn,
      markdown,
      draft?.editing,
      contentsColumnShown,
      toggleContentsColumn,
    ],
  );
  const guidanceOpener = useRef<HTMLElement | null>(null);
  const toggleGuidance = useCallback(() => {
    if (guidanceInColumn) {
      setGuidanceColumnIds((ids) =>
        ids.includes(documentId) ? ids.filter((id) => id !== documentId) : [...ids, documentId],
      );

      return;
    }

    guidanceOpener.current =
      globalThis.document.activeElement instanceof HTMLElement
        ? globalThis.document.activeElement
        : null;
    setGuidanceSheetFor((current) => (current === documentId ? undefined : documentId));
  }, [guidanceInColumn, documentId]);
  // Reported by the mounted source editor, which alone can measure its pane.
  const [sourcePane, setSourcePane] = useState<PaneClass>();
  const wrapPreference = useWrapLinesPreference();
  const wrapLines = useMemo(() => {
    if (!sourcePane) {
      return undefined;
    }

    const checked = wrapLinesFor(wrapPreference, sourcePane);

    return { checked, toggle: () => setWrapLines(sourcePane, !checked) };
  }, [sourcePane, wrapPreference]);
  const owner = useDocumentSave({ specId, document, draft, onSaved });
  const { save: saveOwned, pendingOf, clearError } = owner;

  const { editorRoot, focusEditor, focusContent, focusEditorSoon, focusContentSoon } =
    useEditorFocus();
  const setDraft = useCallback(
    (change: Partial<DocumentDraft>) => {
      const { document: record } = shown.current;
      if (!record || !hasTextDraft(record)) {
        return;
      }

      store.patch(shown.current.specId, record.id, change, () => draftFor(record));
    },
    [store],
  );
  const save = useCallback(
    async (options?: { restoreFocus?: boolean }) => {
      // A slow commit is announced once, after a second; the result is announced when it comes.
      const slow = setTimeout(() => announce(t('documents.save.saving')), 1000);
      const result = await saveOwned().finally(() => clearTimeout(slow));
      if (!result?.ok) {
        return false;
      }

      // Acknowledged once the content is on disk; the commit is the Engine's own (not promised here).
      announce(t('documents.save.saved'));
      // Only the document still on screen is affected by what happens after the response.
      const open = shown.current;
      if (open.key !== documentDraftKey(result.specId, result.documentId)) {
        return true;
      }

      if (options?.restoreFocus) {
        // The header action that triggered the save is disabled once the draft is clean.
        const active = globalThis.document.activeElement;
        if (
          !active ||
          active === globalThis.document.body ||
          active.closest('[data-workspace-header]')
        ) {
          focusEditorSoon();
        }
      }

      return open.draft?.content === result.content;
    },
    [saveOwned, focusEditorSoon, announce, t],
  );
  /** Replaces the draft of the shown document with the version on disk (the new base). */
  const loadDisk = useCallback(async () => {
    const { specId: openSpec, document: open, draft: openDraft } = shown.current;
    if (!open) {
      return false;
    }

    try {
      const fresh = await documentApi.getDocument(openSpec, open.id);
      cache.setQueryData(documentKeys.detail(openSpec, open.id), fresh);
      store.set(openSpec, open.id, {
        ...draftFor(fresh),
        editing: openDraft?.editing ?? false,
      });
      clearError(open.id);

      return true;
    } catch {
      announce(t('documents.conflict.loadFailed'));

      return false;
    }
  }, [documentApi, cache, store, clearError, announce, t]);
  const copyMine = useCallback(() => {
    const content = shown.current.draft?.content ?? '';
    void (async () => {
      if (!(await copyText(content))) {
        announce(t('documents.conflict.copyFailed'));

        return;
      }

      if (await loadDisk()) {
        announce(t('documents.conflict.copied'));
      }
    })();
  }, [loadDisk, announce, t]);
  const requestLoadDisk = useCallback(() => {
    const { document: open } = shown.current;
    if (open) {
      setLoadDiskFor(open.id);
    }
  }, []);
  // Resume replays the written save exactly (its text may no longer be the draft's).
  const resume = useCallback(() => void saveOwned(undefined, { resume: true }), [saveOwned]);
  const toggleShown = useCallback((change: typeof setActualSizeOf) => {
    const { document: open } = shown.current;
    if (!open) {
      return;
    }

    change((ids) =>
      ids.includes(open.id) ? ids.filter((id) => id !== open.id) : [...ids, open.id],
    );
  }, []);
  const toggleActualSize = useCallback(() => toggleShown(setActualSizeOf), [toggleShown]);
  const toggleSource = useCallback(() => toggleShown(setSourceOf), [toggleShown]);
  const download = useCallback(() => {
    const { specId: openSpec, document: open } = shown.current;
    if (!open) {
      return;
    }

    downloadDocument(openSpec, open);
  }, []);
  const toggleEditing = useCallback(() => {
    const { specId: openSpec, document: openDocument, draft: openDraft } = shown.current;
    if (!openDraft || !openDocument) {
      return;
    }

    // Read the position first: hiding the keyboard or swapping the view changes the geometry.
    const position = anchorReader.current?.();
    if (position) {
      store.setAnchor(openSpec, openDocument.id, position);
    }

    const active = globalThis.document.activeElement;
    if (active instanceof HTMLElement && editorRoot.current?.contains(active)) {
      active.blur();
    }

    setDraft({ editing: !openDraft.editing });
    // Wait for the mode switch to render before moving focus into its content.
    focusContentSoon();
  }, [store, setDraft, focusContentSoon, editorRoot]);
  const requestDiscard = useCallback(() => {
    const { document: open, draft: openDraft } = shown.current;
    if (open && openDraft && isDraftDirty(openDraft)) {
      setGuardFor(open.id);
    }
  }, []);
  const showPath = useCallback(() => setPathOpen(true), []);
  const rememberAnchor = useCallback(
    (next: ScrollAnchor) => {
      const { specId: openSpec, document: open } = shown.current;
      if (open) {
        store.setAnchor(openSpec, open.id, next);
      }
    },
    [store],
  );

  const saveCode = apiErrorCode(owner.saveError);
  const locked = saveCode === 'DOCUMENT_RECOVERY_REQUIRED';
  const previewed = markdown && (draft?.editing === false || readOnlyReason !== undefined);
  // The preview shows the stored draft, which does not know of new reads: without unsaved changes it
  // takes the version read, on entering the preview and when a read arrives there. The text of an
  // open editor is never changed. A passive effect, so that a closing editor hands its caret over
  // first. Only a new read or mode counts: right after a save the draft is ahead.
  useEffect(() => {
    const current = document && previewed && !locked ? store.get(specId, document.id) : undefined;
    if (
      !document ||
      !current ||
      isDraftDirty(current) ||
      current.revision === document.revision ||
      // Text typed back to its base while its save runs is unsaved again once the save lands.
      pendingOf(document.id) !== undefined
    ) {
      return;
    }

    // Without the caret and scroll of the text before: they may point outside the new text.
    store.set(specId, document.id, { ...draftFor(document), editing: current.editing });
    clearError(document.id);
  }, [document, previewed, locked, store, specId, pendingOf, clearError]);
  const session = useMemo<DocumentEditorSession | null>(() => {
    if (!document || !draft) {
      return null;
    }

    return {
      specId,
      document,
      draft,
      dirty: textDocument && isDraftDirty(draft),
      saving: owner.saving,
      saveError: owner.saveError,
      readOnlyReason,
      ...(attemptCommit ? { attemptCommit } : {}),
      locked,
      saveBlocked:
        locked || saveCode === 'DOCUMENT_REVISION_CONFLICT' || readOnlyReason !== undefined,
      resume,
      copyMine,
      requestLoadDisk,
      actualSize: actualSizeOf.includes(document.id),
      toggleActualSize,
      sourceShown: sourceOf.includes(document.id),
      toggleSource,
      download,
      setDraft,
      toggleEditing,
      save,
      requestDiscard,
      showPath,
      editorRoot,
      focusEditor,
      focusContent,
      anchor: document ? store.getAnchor(specId, document.id) : undefined,
      rememberAnchor,
      anchorReader,
      outline,
      outlineNavigator,
      reportColumnShown: setColumnShown,
      outlineAvailable,
      outlineOpen,
      openOutline,
      guidance,
      reportGuidanceRoom: setGuidanceRoom,
      guidanceShown,
      toggleGuidance,
      contentsColumnShown,
      contentsToggle,
      reportSourcePane: setSourcePane,
      wrapLines,
    };
  }, [
    specId,
    document,
    draft,
    store,
    owner.saving,
    owner.saveError,
    textDocument,
    readOnlyReason,
    attemptCommit,
    locked,
    saveCode,
    resume,
    copyMine,
    requestLoadDisk,
    actualSizeOf,
    toggleActualSize,
    sourceOf,
    toggleSource,
    download,
    setDraft,
    toggleEditing,
    save,
    requestDiscard,
    showPath,
    editorRoot,
    focusEditor,
    focusContent,
    rememberAnchor,
    outline,
    outlineAvailable,
    outlineOpen,
    openOutline,
    guidance,
    guidanceShown,
    toggleGuidance,
    contentsColumnShown,
    contentsToggle,
    wrapLines,
  ]);

  const name = document?.path ?? '';

  return (
    <SaveOwnerContext.Provider value={owner}>
      <Context.Provider value={session}>
        {children}
        {region}
        {session && (
          <AlertDialog
            open={loadDiskFor !== undefined && loadDiskFor === document?.id}
            onOpenChange={(next) => {
              if (!next) {
                setLoadDiskFor(undefined);
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('documents.conflict.loadTitle')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('documents.conflict.loadBody', { name })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel asChild>
                  <DialogDismiss>{t('common.cancel')}</DialogDismiss>
                </AlertDialogCancel>
                <Button
                  variant="destructive"
                  onClick={() =>
                    void loadDisk().then((loaded) => {
                      if (loaded) {
                        setLoadDiskFor(undefined);
                      }
                    })
                  }
                >
                  {t('documents.conflict.loadConfirm')}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
        {session && <DocumentPathDialog open={pathOpen} path={name} onOpenChange={setPathOpen} />}
        {session && (
          <DocumentOutlineSheet
            open={outlineOpen}
            headings={outline.headings}
            activeLine={outlineActive}
            onOpenChange={(next) => {
              if (!next) {
                setOpenedFor(undefined);
              }
            }}
            onSelected={(line, pointer) => outlineNavigator.current?.goTo(line, pointer)}
            restoreFocusTo={() =>
              // A menu item that opened the sheet is gone by now: the document heading is the next best place.
              outlineOpener.current?.isConnected ? outlineOpener.current : regionHeading()
            }
          />
        )}
        {session && (
          <DocumentGuidanceSheet
            open={guidanceShown === 'sheet'}
            guidance={guidance}
            onOpenChange={(next) => {
              if (!next) {
                setGuidanceSheetFor(undefined);
              }
            }}
            restoreFocusTo={() =>
              // Opened from the menu: its item is gone, so the guidance toggle takes focus back.
              guidanceOpener.current?.isConnected
                ? guidanceOpener.current
                : (globalThis.document.querySelector<HTMLElement>('[data-guidance-toggle]') ??
                  regionHeading())
            }
          />
        )}
        {session && (
          <UnsavedChangesDialog
            open={guardFor === document?.id}
            description={t('documents.dialogs.unsaved.discardDescription', { name })}
            saveLabel={t('documents.dialogs.unsaved.save')}
            pending={session.saving}
            onContinue={() => setGuardFor(undefined)}
            onDiscard={() => {
              focusAfterDiscard.current = true;
              const { document: read, draft: discarded } = session;
              if (!locked && read.revision !== discarded.revision) {
                // A newer version was read meanwhile: the edit starts again from it, and a refusal
                // of the discarded text (the conflict) no longer applies.
                store.set(specId, read.id, { ...draftFor(read), editing: true });
                clearError(read.id);
              } else {
                session.setDraft({ content: discarded.baseline, editing: true });
              }

              setGuardFor(undefined);
            }}
            onSave={() =>
              void session.save().then((saved) => {
                if (saved) {
                  setGuardFor(undefined);
                }
              })
            }
            onCloseAutoFocus={(event) => {
              if (focusAfterDiscard.current) {
                event.preventDefault();
                focusAfterDiscard.current = false;
                focusEditorSoon();
              }
            }}
          />
        )}
      </Context.Provider>
    </SaveOwnerContext.Provider>
  );
}
