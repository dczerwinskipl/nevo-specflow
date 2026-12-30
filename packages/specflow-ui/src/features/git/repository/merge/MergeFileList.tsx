import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useMessage } from '../../../../i18n/message';
import { useTranslation } from 'react-i18next';
import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';
import { useMergeAnswers } from '../../branch-update/mergeAnswers';
import { FileList, useFileList } from '../../changes/list/FileList';
import { fileRowHeight } from '../../changes/list/FileRow';
import type { ConflictFile } from '../../branch-update/statusView';
import type { Selection } from '../address';
import { ListFrame, isChosen, type FullListProps } from '../list/ListFrame';
import { listTitle } from '../list/listOf';
import { useListScroller } from '../list/useListScroller';
import { whatHappened } from '../model/merge';
import { canOpen, type OpenMerge, type OutsideFile } from '../model/model';
import { statusOf } from '../model/selection';
import { Note } from '../sections/Section';
import { ConflictRow, OutsideRow } from './MergeFileRows';

/** What stands under a row, in px, as `MergeFileRows` draws it. */
const SENTENCE = 20;
const CHOICE = 28;
const TOUCH_CHOICE = 44;
const AFTER_CONFLICT = 12;
const AFTER_OUTSIDE = 8;

function heightOf(file: ConflictFile | OutsideFile, isTouch: boolean, canAnswer: boolean): number {
  const choice = !canAnswer ? 0 : isTouch ? TOUCH_CHOICE : CHOICE;
  if ('change' in file) {
    return (
      fileRowHeight(file.path, isTouch, true) +
      (file.change === 'staged' ? 0 : choice) +
      AFTER_OUTSIDE
    );
  }

  return (
    fileRowHeight(file.path, isTouch) +
    (whatHappened(file) ? SENTENCE + choice + AFTER_CONFLICT : 0)
  );
}

/**
 * The files of a merge that waits, in full: what is left to do first, with the same answers under
 * them as on the page. The ones outside the conflict stand under their folders.
 */
export function MergeFileList({
  merge,
  ...props
}: FullListProps & { readonly list: 'conflict' | 'outside'; readonly merge: OpenMerge }) {
  const { model, list, selected, onShow } = props;
  const { t } = useTranslation();
  const say = useMessage();
  const isTouch = useCoarsePointer();
  const scroller = useListScroller();
  const answers = useMergeAnswers(merge.operationId);
  const [query, setQuery] = useState(props.query ?? '');
  const asked = useDeferredValue(query).trim().toLowerCase();
  const { conflicts, outside, canAnswer } = merge;
  const files = useMemo(
    () =>
      (list === 'conflict' ? conflicts : outside).filter(({ path }) =>
        path.toLowerCase().includes(asked),
      ),
    [list, conflicts, outside, asked],
  );
  const heightOfFile = useCallback(
    (file: ConflictFile | OutsideFile) => heightOf(file, isTouch, canAnswer),
    [isTouch, canAnswer],
  );
  const lines = useFileList(files, heightOfFile, list === 'outside');
  const status = statusOf(model);
  const entryOf = (path: string) => {
    const to: Selection = { show: list, item: path };

    return {
      selected: isChosen(selected, to),
      onOpen: canOpen(model, to) ? () => onShow({ ...to, list }, { query }) : undefined,
    };
  };

  return (
    <ListFrame props={props} query={query} onQuery={setQuery} onKeyDown={lines.onKeyDown}>
      {files.length === 0 ? (
        <Note>{t('git.page.noMatch')}</Note>
      ) : (
        <div className="-mx-2">
          <FileList
            list={lines}
            scroller={scroller}
            label={say(listTitle(model, list))}
            start={selected?.show === list ? selected.item : undefined}
          >
            {(file) =>
              'change' in file ? (
                <OutsideRow
                  isInFolder
                  file={file}
                  status={status(file.path)}
                  answer={{
                    isChosen: answers.included.has(file.path),
                    isReviewed: answers.marks.has(file.path),
                    onChange: canAnswer ? answers.onInclude : undefined,
                  }}
                  {...entryOf(file.path)}
                />
              ) : (
                <ConflictRow
                  isInList
                  file={file}
                  status={status(file.path)}
                  answer={{
                    isChosen: answers.accepted.has(file.path),
                    isReviewed: answers.marks.has(file.path),
                    onChange: canAnswer ? answers.onAccept : undefined,
                  }}
                  {...entryOf(file.path)}
                />
              )
            }
          </FileList>
        </div>
      )}
    </ListFrame>
  );
}
