import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useAppServices } from '../../../app/useAppServices';
import {
  createKeyedStore,
  useKeyedStoreValue,
  type KeyedStore,
} from '../../../shared/state/keyedStore';
import { savedMarksOf, type ChosenAs, type ReviewMark, type SavedMark } from './reviewMarks';

/** The owner's part in one stopped merge. */
export interface MergeAnswers {
  /** Files outside the conflicts that go into the merge commit. */
  readonly included: ReadonlySet<string>;
  /** Conflicts kept as Git left them. */
  readonly accepted: ReadonlySet<string>;
  /** The files that were read, each with what it was then. */
  readonly marks: ReadonlyMap<string, ReviewMark>;
  /**
   * Files that were read and are other ones since, until they are read again; writing the old content
   * back does not change that. `false`: only the merge is known to be another one, not this file.
   */
  readonly changed: ReadonlyMap<string, boolean>;
}

type Answers = KeyedStore<MergeAnswers>;

const NONE: MergeAnswers = {
  included: new Set(),
  accepted: new Set(),
  marks: new Map(),
  changed: new Map(),
};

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

const without = <Value,>(entries: ReadonlyMap<string, Value>, paths: ReadonlySet<string>) =>
  new Map([...entries].filter(([path]) => !paths.has(path)));

const chosenAs = ({ accepted, included }: MergeAnswers, path: string): ChosenAs | undefined =>
  accepted.has(path) ? 'accepted' : included.has(path) ? 'included' : undefined;

const toSave = (answers: MergeAnswers): readonly SavedMark[] =>
  [...answers.marks].map(([path, mark]) => ({ path, ...mark, chosen: chosenAs(answers, path) }));

const pathsOf = (saved: readonly SavedMark[], as: ChosenAs) =>
  new Set(saved.flatMap(({ path, chosen }) => (chosen === as ? [path] : [])));

const fromSaved = (saved: readonly SavedMark[]): MergeAnswers => ({
  ...NONE,
  included: pathsOf(saved, 'included'),
  accepted: pathsOf(saved, 'accepted'),
  marks: new Map(
    saved.map(({ path, shown, content, fingerprint }) => [path, { shown, content, fingerprint }]),
  ),
});

/** One file that was read. */
export interface FileMark {
  readonly path: string;
  readonly mark: ReviewMark;
  /** The same press makes the choice about it. */
  readonly chosen?: ChosenAs | undefined;
}

/** The answers given about one merge; outside the application those of this component. */
export function useMergeAnswers(operationId: string | undefined) {
  const visit = useContext(Context);
  const [own] = useState(() => createKeyedStore<MergeAnswers>());
  const { authStore } = useAppServices();
  const saved = useMemo(() => savedMarksOf(authStore), [authStore]);
  const store = visit ?? own;
  const key = operationId ?? '';
  // Read once, for a page that was loaded again; from the first answer on the store has them.
  const before = useMemo(
    () => (operationId === undefined ? NONE : fromSaved(saved.load(operationId))),
    [saved, operationId],
  );
  const answers = useKeyedStoreValue(store, key) ?? before;
  const change = (next: (current: MergeAnswers) => MergeAnswers) => {
    store.update(key, (current) => next(current ?? before));
    saved.save(key, toSave(store.get(key) ?? NONE));
  };

  /** Another choice about a file is another file in the commit: its review was not of that one. */
  const choose = (as: ChosenAs) => (path: string, isChosen: boolean) =>
    change((current) => ({
      ...current,
      [as]: withPath(current[as], path, isChosen),
      marks: without(current.marks, new Set([path])),
    }));

  return {
    ...answers,
    onInclude: choose('included'),
    onAccept: choose('accepted'),
    onReview: (files: readonly FileMark[]) =>
      change((current) => ({
        included: new Set([
          ...current.included,
          ...files.flatMap(({ path, chosen }) => (chosen === 'included' ? [path] : [])),
        ]),
        accepted: new Set([
          ...current.accepted,
          ...files.flatMap(({ path, chosen }) => (chosen === 'accepted' ? [path] : [])),
        ]),
        marks: new Map([...current.marks, ...files.map(({ path, mark }) => [path, mark] as const)]),
        changed: without(current.changed, new Set(files.map(({ path }) => path))),
      })),
    onUndoReview: (paths: readonly string[]) =>
      change((current) => ({ ...current, marks: without(current.marks, new Set(paths)) })),
    /** These are other files now. */
    onOutdated: (files: ReadonlyMap<string, boolean>, gone: readonly string[] = []) =>
      change((current) => ({
        ...current,
        marks: without(current.marks, new Set([...files.keys(), ...gone])),
        changed: new Map([...current.changed, ...files]),
      })),
  };
}
