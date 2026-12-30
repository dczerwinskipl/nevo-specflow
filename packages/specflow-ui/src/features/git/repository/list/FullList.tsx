import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';
import { FileList, useFileList } from '../../changes/list/FileList';
import { FileRow, fileRowHeight } from '../../changes/list/FileRow';
import { MergeFileList } from '../merge/MergeFileList';
import { isCommitList } from '../model/lists';
import { canOpen, type PageFile } from '../model/model';
import { useCommitList } from '../reads/commitLists';
import { Note } from '../sections/Section';
import { CommitList } from './CommitList';
import { ListFrame, isChosen, type FullListProps } from './ListFrame';
import { filesOf, listTitle } from './listOf';
import { useListScroller } from './useListScroller';
import { WholeBranch } from './WholeBranch';

/** A search of commits reads from the Runtime: not for every letter. */
const SEARCH_AFTER_MS = 250;

/**
 * One list of the page in full, with a search. Beside a diff it takes the place of the sections, so
 * one file or commit after the other can be read without losing the list; on a phone it is a screen.
 */
export function FullList(props: FullListProps) {
  const { list, model } = props;
  if (isCommitList(list)) {
    return <Commits {...props} list={list} />;
  }

  return model.merge && (list === 'conflict' || list === 'outside') ? (
    <MergeFileList {...props} list={list} merge={model.merge} />
  ) : (
    <Names {...props} />
  );
}

function Commits(
  props: FullListProps & { readonly list: 'unpushed' | 'origin' | 'incoming' | 'history' },
) {
  const { model, list, isComparing = false, selected, onShow } = props;
  const [query, setQuery] = useState(props.query ?? '');
  const [asked, setAsked] = useState(query.trim());
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query.trim()), SEARCH_AFTER_MS);

    return () => clearTimeout(timer);
  }, [query]);
  const commits = useCommitList(model.specId, model[list].range, asked);

  return (
    <ListFrame props={props} query={query} onQuery={setQuery}>
      {list === 'history' && !query.trim() ? (
        <WholeBranch
          model={model}
          isComparing={isComparing}
          entryOf={(to) => ({
            selected: isChosen(selected, to),
            onOpen: canOpen(model, to) ? () => onShow({ ...to, list }, { query }) : undefined,
          })}
        />
      ) : null}
      <CommitList
        list={commits}
        entryOf={(commit) => {
          const to = { show: 'commit', item: commit.sha } as const;

          return {
            selected: isChosen(selected, to),
            onOpen: canOpen(model, to)
              ? () => onShow({ ...to, list }, { query, commit })
              : undefined,
          };
        }}
      />
    </ListFrame>
  );
}

/** The names of the files, for somebody who may not see what changed in them: no row opens. */
function Names(props: FullListProps) {
  const { model, list } = props;
  const { t } = useTranslation();
  const say = useMessage();
  const [query, setQuery] = useState(props.query ?? '');
  // A keystroke updates the field at once; the list follows when React has time.
  const asked = useDeferredValue(query).trim().toLowerCase();
  const files = useMemo(
    () => filesOf(model, list).filter(({ path }) => path.toLowerCase().includes(asked)),
    [model, list, asked],
  );
  const isTouch = useCoarsePointer();
  const heightOf = useCallback(
    ({ path }: PageFile) => fileRowHeight(path, isTouch, true),
    [isTouch],
  );
  const lines = useFileList(files, heightOf);
  const scroller = useListScroller();

  return (
    <ListFrame props={props} query={query} onQuery={setQuery} onKeyDown={lines.onKeyDown}>
      {files.length === 0 ? (
        <Note>{t('git.page.noMatch')}</Note>
      ) : (
        <div className="-mx-2">
          <FileList list={lines} scroller={scroller} label={say(listTitle(model, list))}>
            {(file) => <FileRow isInFolder file={file} />}
          </FileList>
        </div>
      )}
    </ListFrame>
  );
}
