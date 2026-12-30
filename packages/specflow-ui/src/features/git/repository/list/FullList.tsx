import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon, Skeleton, cn } from '@nevo/ui';
import { ChevronLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { TreeSearchField } from '../../../../shared/document-tree';
import { productIcons } from '../../../../shared/product-icons';
import type { BranchCommit } from '../../branch-update/api';
import type { ListName, Selection } from '../address';
import { isCommitList, isCompared } from '../model/lists';
import type { PageFile, RepositoryModel } from '../model/model';
import { useCommitList } from '../reads/commitLists';
import { LabelRow } from '../sections/Row';
import { headingClassName, Note } from '../sections/Section';
import { CommitList } from './CommitList';
import { FileList, useFileList } from './FileList';
import { filesOf, listCount, listTitle } from './listOf';

/** A search of commits reads from the Runtime: not for every letter. */
const SEARCH_AFTER_MS = 250;

/** What the list knows of the choice that the page may not. */
interface Shown {
  readonly query: string;
  readonly commit?: BranchCommit;
}

export interface FullListProps {
  readonly model: RepositoryModel;
  readonly list: ListName;
  /** Of a comparison: which pull request, or which part of the branch. */
  readonly item?: string | undefined;
  /** The files of a comparison; `undefined` while they are read. */
  readonly compared: readonly PageFile[] | undefined;
  readonly selected: Selection | undefined;
  /** What was searched for when the list was left; without it the list opens whole. */
  readonly query?: string | undefined;
  readonly onShow: (next: Selection, from: Shown) => void;
  /** Absent on a phone, whose header has the way back and the title, and beside the page. */
  readonly onBack?: (() => void) | undefined;
  /** Between the page and the diff on a very wide screen: a title and nothing to go back from. */
  readonly isBeside?: boolean;
}

/**
 * One list of the page in full, with a search. Beside a diff it takes the place of the sections, so
 * one file or commit after the other can be read without losing the list; on a phone it is a screen.
 */
export function FullList(props: FullListProps) {
  return isCommitList(props.list) ? <Commits {...props} list={props.list} /> : <Files {...props} />;
}

function Frame({
  props: { model, list, item, compared, onBack, isBeside = false },
  query,
  onQuery,
  onKeyDown,
  children,
}: {
  readonly props: FullListProps;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const heading = useRef<HTMLHeadingElement>(null);
  const isInPlace = onBack !== undefined;
  // The row that opened the list left with the sections: the reader goes on from the list's name.
  useEffect(() => {
    if (isInPlace) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [isInPlace]);

  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)]"
      data-full-list={list}
      onKeyDown={onKeyDown}
    >
      <div
        className={cn(
          'sticky top-0 z-10 grid min-w-0 gap-3 bg-workspace-material pb-3',
          isInPlace || isBeside ? '-mt-4 pt-4' : '-mt-3 pt-3',
        )}
      >
        {isInPlace || isBeside ? (
          <div className="grid justify-items-start gap-3">
            {onBack ? (
              <TextAction className="inline-flex items-center gap-1 text-body-sm" onClick={onBack}>
                <Icon name={ChevronLeft} size="sm" />
                {t('git.page.back')}
              </TextAction>
            ) : null}
            <div className="flex min-w-0 items-center gap-2">
              <h2 ref={heading} tabIndex={-1} className={cn(headingClassName, 'outline-none')}>
                {say(listTitle(model, list, item))}
              </h2>
              <span className="text-body-sm text-content-muted">
                {listCount(model, list, compared)}
              </span>
            </div>
          </div>
        ) : null}
        <TreeSearchField
          className="pointer-coarse:[&_input]:min-h-11"
          label={t(isCommitList(list) ? 'git.page.searchCommits' : 'git.page.searchFiles')}
          value={query}
          onChange={onQuery}
          onClear={() => onQuery('')}
        />
      </div>
      {children}
    </div>
  );
}

const isChosen = (selected: Selection | undefined, to: Selection) =>
  selected?.show === to.show && selected?.item === to.item && selected?.file === to.file;

function Commits(props: FullListProps & { readonly list: 'unpushed' | 'origin' | 'incoming' }) {
  const { model, list, selected, onShow } = props;
  const [query, setQuery] = useState(props.query ?? '');
  const [asked, setAsked] = useState(query.trim());
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query.trim()), SEARCH_AFTER_MS);

    return () => clearTimeout(timer);
  }, [query]);
  const commits = useCommitList(model.specId, model[list].range, asked);

  return (
    <Frame props={props} query={query} onQuery={setQuery}>
      <CommitList
        list={commits}
        entryOf={(commit) => {
          const to = { show: 'commit', item: commit.sha } as const;

          return {
            selected: isChosen(selected, to),
            onOpen: () => onShow({ ...to, list }, { query, commit }),
          };
        }}
      />
    </Frame>
  );
}

function Files(props: FullListProps) {
  const { model, list, item, compared, selected, onShow } = props;
  const { t } = useTranslation();
  const say = useMessage();
  const [query, setQuery] = useState(props.query ?? '');
  // A keystroke updates the field at once; the list follows when React has time.
  const asked = useDeferredValue(query).trim().toLowerCase();
  const all = isCompared(list) ? compared : filesOf(model, list);
  const files = useMemo(
    () => (all ?? []).filter(({ path }) => path.toLowerCase().includes(asked)),
    [all, asked],
  );
  const lines = useFileList(files);
  const whole: Selection = { show: list, ...(item === undefined ? {} : { item }) };
  const entry = (to: Selection) => ({
    selected: isChosen(selected, to),
    onOpen: () => onShow({ ...to, list }, { query }),
  });

  return (
    <Frame props={props} query={query} onQuery={setQuery} onKeyDown={lines.onKeyDown}>
      {all === undefined ? (
        <div className="grid gap-3 py-1" role="status" aria-label={t('git.page.loading')}>
          {['w-64', 'w-56', 'w-72', 'w-48'].map((width) => (
            <Skeleton key={width} className={`h-4 max-w-full ${width}`} />
          ))}
        </div>
      ) : (
        <>
          {isCompared(list) && !asked ? (
            <div className="pb-3">
              <LabelRow
                icon={productIcons.changes}
                label={t('git.page.allChanges')}
                {...entry(whole)}
              />
            </div>
          ) : null}
          {files.length === 0 ? (
            <Note>{t('git.page.noMatch')}</Note>
          ) : (
            <FileList
              list={lines}
              label={say(listTitle(model, list, item))}
              entryOf={(path) =>
                entry(isCompared(list) ? { ...whole, file: path } : { show: list, item: path })
              }
            />
          )}
        </>
      )}
    </Frame>
  );
}
