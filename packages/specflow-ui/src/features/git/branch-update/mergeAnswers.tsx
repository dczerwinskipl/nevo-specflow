import { createContext, useContext, useState, type ReactNode } from 'react';
import type { ContinueReadiness, ReviewedFile } from '@nevo/specflow-contracts/specs';
import {
  createKeyedStore,
  useKeyedStoreValue,
  type KeyedStore,
} from '../../../shared/state/keyedStore';
import { filesOfReadiness, type ReviewedFiles } from './reviewedFiles';

/** The owner's word that the resolved files were read, with what they were at that moment. */
export interface Reviewed {
  readonly fingerprint: string;
  /** The one of the status, read without the owner's choices: it can know of a change earlier. */
  readonly statusFingerprint: string | undefined;
  readonly files: ReviewedFiles;
  /** What the page showed of them then; it is what the Engine compares with the merge. */
  readonly shown: readonly ReviewedFile[];
  /**
   * These files were found to be other ones since, by the page or by the Engine: it is over, also
   * when they hold again what they did.
   */
  readonly outdated?: readonly string[];
}

/** The owner's part in one stopped merge. */
export interface MergeAnswers {
  /** Files outside the conflicts that go into the merge commit. */
  readonly included: ReadonlySet<string>;
  /** Conflicts kept as Git left them. */
  readonly accepted: ReadonlySet<string>;
  readonly reviewed: Reviewed | undefined;
}

type Answers = KeyedStore<MergeAnswers>;

const NONE: MergeAnswers = { included: new Set(), accepted: new Set(), reviewed: undefined };

const Context = createContext<Answers | null>(null);

/**
 * The answers of the visit, by merge. The Repository page asks for them and so does its list in full,
 * which on a phone is a screen of its own.
 */
export function MergeAnswersProvider({ children }: { readonly children: ReactNode }) {
  const [answers] = useState(() => createKeyedStore<MergeAnswers>());

  return <Context.Provider value={answers}>{children}</Context.Provider>;
}

const withPath = (paths: ReadonlySet<string>, path: string, isIn: boolean) =>
  new Set(isIn ? [...paths, path] : [...paths].filter((one) => one !== path));

/** The answers given about one merge; outside the application those of this component. */
export function useMergeAnswers(operationId: string | undefined) {
  const visit = useContext(Context);
  const [own] = useState(() => createKeyedStore<MergeAnswers>());
  const store = visit ?? own;
  const key = operationId ?? '';
  const answers = useKeyedStoreValue(store, key) ?? NONE;
  const change = (next: (current: MergeAnswers) => MergeAnswers) =>
    store.update(key, (current) => next(current ?? NONE));

  return {
    ...answers,
    // Another choice is another merge commit: what was reviewed before is not it.
    onInclude: (path: string, isIncluded: boolean) =>
      change((current) => ({
        ...current,
        included: withPath(current.included, path, isIncluded),
        reviewed: undefined,
      })),
    onAccept: (path: string, isAccepted: boolean) =>
      change((current) => ({
        ...current,
        accepted: withPath(current.accepted, path, isAccepted),
        reviewed: undefined,
      })),
    onReviewed: (
      readiness: ContinueReadiness,
      statusFingerprint: string | undefined,
      shown: readonly ReviewedFile[] | undefined,
    ) =>
      change((current) => ({
        ...current,
        reviewed: shown && {
          fingerprint: readiness.reviewFingerprint,
          statusFingerprint,
          files: filesOfReadiness(readiness),
          shown,
        },
      })),
    onOutdated: (paths: readonly string[]) =>
      change((current) => ({
        ...current,
        reviewed: current.reviewed && { ...current.reviewed, outdated: paths },
      })),
  };
}
