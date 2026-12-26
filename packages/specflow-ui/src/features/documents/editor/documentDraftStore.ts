import type { DocumentContent } from '@nevo/specflow-contracts/documents';
import type { EditorView } from '@codemirror/view';
import { createKeyedStore, type KeyedStore } from '../../../shared/state/keyedStore';
import type { ScrollAnchor } from './documentScrollAnchor';

export interface DocumentDraft {
  content: string;
  baseline: string;
  revision: string;
  editing: boolean;
  viewState?: {
    anchor: number;
    head: number;
    scrollTop: number;
    scrollLeft: number;
    scrollSnapshot?: ReturnType<EditorView['scrollSnapshot']>;
  };
}

/**
 * The spec id is URI-encoded, so it never contains ':' and the FIRST ':' always separates it from
 * the document id (which may contain anything).
 */
export const documentDraftKey = (spec: string, document: string) =>
  `${encodeURIComponent(spec)}:${document}`;

/**
 * Accepts only keys built by `documentDraftKey`; `decodeURIComponent` is not guarded against
 * foreign input and may throw on it.
 */
export function parseDocumentDraftKey(key: string): { specId: string; documentId: string } {
  const at = key.indexOf(':');

  return {
    specId: decodeURIComponent(key.slice(0, at)),
    documentId: key.slice(at + 1),
  };
}

/** The single definition of "has unsaved changes". */
export const isDraftDirty = (draft: Pick<DocumentDraft, 'content' | 'baseline'>): boolean =>
  draft.content !== draft.baseline;

/**
 * An opened editable document defaults to Preview, not Edit; see DocumentEditor. Images and files
 * that cannot be shown carry no `content`: the editor uses this only as a view-only value and never
 * stores it (no draft, never dirty; see `hasTextDraft`).
 */
export function draftFor(record: DocumentContent): DocumentDraft {
  const content = record.content ?? '';

  return {
    content,
    baseline: content,
    revision: record.revision,
    editing: false,
  };
}

/**
 * The draft once the document was read again: without unsaved changes it takes the version read
 * (text, base and revision) and keeps the mode and the caret; unsaved text stays on its own base.
 */
export function draftOnRecord(draft: DocumentDraft, record: DocumentContent): DocumentDraft {
  return isDraftDirty(draft) || draft.revision === record.revision
    ? draft
    : { ...draft, ...draftFor(record), editing: draft.editing };
}

/** Acknowledges exactly the submitted snapshot while preserving edits made during IO. */
export function reconcileSavedDraft(
  current: DocumentDraft,
  submitted: string,
  revision: string,
): DocumentDraft {
  return { ...current, baseline: submitted, revision, editing: current.editing };
}

/**
 * Visit-scoped editing state of documents (never persisted), one entry per document. Readers
 * subscribe to a single document, so an edit, cursor or scroll update of one document does not
 * re-render consumers of another. Reading positions are kept out of reactive state (no re-render
 * per scroll).
 */
export interface DocumentDraftStore {
  get(specId: string, documentId: string): DocumentDraft | undefined;
  set(specId: string, documentId: string, draft: DocumentDraft): void;
  update(
    specId: string,
    documentId: string,
    next: (current: DocumentDraft | undefined) => DocumentDraft | undefined,
  ): void;
  /** Merges a change into the stored draft, starting from `initial()` when there is none. */
  patch(
    specId: string,
    documentId: string,
    change: Partial<DocumentDraft>,
    initial: () => DocumentDraft,
  ): void;
  remove(specId: string, documentId: string): void;
  /** Changes whenever a draft is explicitly removed, even if reopened with the same id. */
  incarnation(specId: string, documentId: string): number;
  subscribe(specId: string, documentId: string, listener: () => void): () => void;
  /** Ids of the documents of one spec whose draft has unsaved changes, in insertion order. */
  dirtyIds(specId: string): string[];
  /** Notified when any draft of the spec changes, is added or removed. */
  subscribeSpec(specId: string, listener: () => void): () => void;
  getAnchor(specId: string, documentId: string): ScrollAnchor | undefined;
  setAnchor(specId: string, documentId: string, anchor: ScrollAnchor): void;
  /** Forgets a reading position (the document moved to another id). */
  removeAnchor(specId: string, documentId: string): void;
}

export function createDocumentDraftStore(): DocumentDraftStore {
  const drafts: KeyedStore<DocumentDraft> = createKeyedStore();
  const anchors = new Map<string, ScrollAnchor>();
  const incarnations = new Map<string, number>();

  return {
    get: (s, d) => drafts.get(documentDraftKey(s, d)),
    set: (s, d, draft) => drafts.set(documentDraftKey(s, d), draft),
    update: (s, d, next) => drafts.update(documentDraftKey(s, d), next),
    patch: (s, d, change, initial) =>
      drafts.update(documentDraftKey(s, d), (current) => ({
        ...(current ?? initial()),
        ...change,
      })),
    remove: (s, d) => {
      const key = documentDraftKey(s, d);
      incarnations.set(key, (incarnations.get(key) ?? 0) + 1);
      drafts.remove(key);
    },
    incarnation: (s, d) => incarnations.get(documentDraftKey(s, d)) ?? 0,
    subscribe: (s, d, listener) => drafts.subscribe(documentDraftKey(s, d), listener),
    dirtyIds: (specId) => {
      const ids: string[] = [];
      for (const key of drafts.keys()) {
        const parsed = parseDocumentDraftKey(key);
        if (parsed.specId !== specId) {
          continue;
        }

        const draft = drafts.get(key);
        if (draft && isDraftDirty(draft)) {
          ids.push(parsed.documentId);
        }
      }

      return ids;
    },
    subscribeSpec: (specId, listener) =>
      drafts.subscribeAll((key) => {
        if (parseDocumentDraftKey(key).specId === specId) {
          listener();
        }
      }),
    getAnchor: (s, d) => anchors.get(documentDraftKey(s, d)),
    setAnchor: (s, d, anchor) => void anchors.set(documentDraftKey(s, d), anchor),
    removeAnchor: (s, d) => void anchors.delete(documentDraftKey(s, d)),
  };
}
