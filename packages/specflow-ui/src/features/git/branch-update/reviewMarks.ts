import type { ReviewedFile } from '@nevo/specflow-contracts/specs';
import { authSessionIdentity, type AuthStore } from '../../../auth/store';
import type { HeldFile } from './reviewedFiles';

/** The owner's word that one file of a merge was read, with what it was at that moment. */
export interface ReviewMark {
  /** What the page showed of it; it goes with Continue, and the Engine compares it with the merge. */
  readonly shown: ReviewedFile['shown'];
  /** What the merge had in it; absent where the Runtime does not say. */
  readonly content?: string | undefined;
  /** Of the status at that moment: it tells one content from another where none is named. */
  readonly fingerprint: string;
}

/**
 * Whether a mark still speaks of its file. `changed`: it is another file now. `unknown`: nobody names
 * the content of this file, and something in the merge is not what it was. `gone`: the merge has no
 * such file any more.
 */
export function markState(
  { shown, content, fingerprint }: ReviewMark,
  file: HeldFile | undefined,
  /** Of the status now. */
  now: string,
): 'holds' | 'changed' | 'unknown' | 'gone' {
  if (!file) {
    return 'gone';
  }

  if (file.isThere !== (shown !== 'absent')) {
    return 'changed';
  }

  if (!file.isThere) {
    return 'holds';
  }

  if (content !== undefined && file.content !== undefined) {
    return content === file.content ? 'holds' : 'changed';
  }

  return content === file.content && fingerprint === now ? 'holds' : 'unknown';
}

/** What a file is kept in the merge by, when that is the owner's choice. */
export type ChosenAs = 'accepted' | 'included';

export interface SavedMark extends ReviewMark {
  readonly path: string;
  /** The choice comes back with its mark, for the same content only. */
  readonly chosen?: ChosenAs | undefined;
}

/**
 * The marks of this tab, so that a reload does not take back the review of dozens of files. They are
 * only a help: each holds for its own content, and the Engine checks all of it again.
 */
export interface SavedMarks {
  readonly load: (operationId: string) => readonly SavedMark[];
  readonly save: (operationId: string, marks: readonly SavedMark[]) => void;
}

const isShown = (value: unknown): value is ReviewedFile['shown'] =>
  typeof value === 'string' && /^(?:absent|not-shown|unchanged|[0-9a-f]{64})$/.test(value);

function isMark(value: unknown): value is SavedMark {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const { path, shown, content, fingerprint, chosen } = value as Record<string, unknown>;

  return (
    typeof path === 'string' &&
    isShown(shown) &&
    (content === undefined || typeof content === 'string') &&
    typeof fingerprint === 'string' &&
    (chosen === undefined || chosen === 'accepted' || chosen === 'included')
  );
}

export function savedMarksOf(authStore: AuthStore): SavedMarks {
  const auth = authStore.getState();
  const reader = auth.status === 'ready' ? authSessionIdentity(auth.session) : 'unknown';
  const keyOf = (operationId: string) => `specflow.merge-review.v1:${reader}:${operationId}`;

  return {
    load: (operationId) => {
      try {
        const saved: unknown = JSON.parse(sessionStorage.getItem(keyOf(operationId)) ?? '[]');

        return Array.isArray(saved) ? saved.filter(isMark) : [];
      } catch {
        return [];
      }
    },
    save: (operationId, marks) => {
      try {
        if (marks.length === 0) {
          sessionStorage.removeItem(keyOf(operationId));
        } else {
          sessionStorage.setItem(keyOf(operationId), JSON.stringify(marks));
        }
      } catch {
        // Storage full or blocked: the marks still hold until the page is left.
      }
    },
  };
}
