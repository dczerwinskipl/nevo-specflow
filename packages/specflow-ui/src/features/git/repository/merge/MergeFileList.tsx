import { useDeferredValue, useMemo, useState } from 'react';
import { useMessage } from '../../../../i18n/message';
import { useTranslation } from 'react-i18next';
import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';
import { WindowedRows, useRowKeys, type WindowedRow } from '../../../../shared/windowed-list';
import { useMergeAnswers } from '../../branch-update/mergeAnswers';
import type { ConflictFile } from '../../branch-update/statusView';
import type { Selection } from '../address';
import { FolderName, byFolder, folderRow, useListScroller, type FileLine } from '../list/folders';
import { ListFrame, isChosen, type FullListProps } from '../list/ListFrame';
import { listTitle } from '../list/listOf';
import { whatHappened } from '../model/merge';
import { canOpen, type OpenMerge, type OutsideFile } from '../model/model';
import { Note } from '../sections/Section';
import { ConflictRow, OutsideRow } from './MergeFileRows';

type Line = FileLine<OutsideFile> | { readonly kind: 'conflict'; readonly file: ConflictFile };

/** The heights of the parts of a line, in px, as `MergeFileRows` draws them. */
const MOUSE = { row: 28, sentence: 20, choice: 28 };
const TOUCH = { row: 44, sentence: 20, choice: 44 };
const AFTER_CONFLICT = 12;
const AFTER_OUTSIDE = 8;

function rowOf(line: Line, isTouch: boolean, canAnswer: boolean): WindowedRow {
  const height = isTouch ? TOUCH : MOUSE;
  const choice = canAnswer ? height.choice : 0;
  switch (line.kind) {
    case 'folder':
      return folderRow(line);
    case 'conflict': {
      const { row, sentence } = height;

      return {
        key: line.file.path,
        height: whatHappened(line.file) ? row + sentence + choice + AFTER_CONFLICT : row,
      };
    }

    case 'file':
      return {
        key: line.file.path,
        height: height.row + (line.file.change === 'staged' ? 0 : choice) + AFTER_OUTSIDE,
      };
  }
}

/**
 * The files of a merge that waits, in full: what is left to do first, with the same answers under
 * them as on the page. The ones outside the conflict stand under their folders.
 */
export function MergeFileList({
  merge,
  ...props
}: FullListProps & { readonly list: 'conflict' | 'outside'; readonly merge: OpenMerge }) {
  const { model, list, item, selected, onShow } = props;
  const { t } = useTranslation();
  const say = useMessage();
  const isTouch = useCoarsePointer();
  const scroller = useListScroller();
  const answers = useMergeAnswers(merge.operationId);
  const [query, setQuery] = useState(props.query ?? '');
  const asked = useDeferredValue(query).trim().toLowerCase();
  const { conflicts, outside, canAnswer } = merge;
  const lines = useMemo((): readonly Line[] => {
    const isAsked = ({ path }: { readonly path: string }) => path.toLowerCase().includes(asked);

    return list === 'conflict'
      ? conflicts.filter(isAsked).map((file) => ({ kind: 'conflict', file }))
      : byFolder(outside.filter(isAsked));
  }, [list, conflicts, outside, asked]);
  const rows = useMemo(
    () => lines.map((line) => rowOf(line, isTouch, canAnswer)),
    [lines, isTouch, canAnswer],
  );
  const { focus, onKeyDown } = useRowKeys(rows);
  const entryOf = (path: string) => {
    const to: Selection = { show: list, item: path };

    return {
      selected: isChosen(selected, to),
      onOpen: canOpen(model, to) ? () => onShow({ ...to, list }, { query }) : undefined,
    };
  };

  return (
    <ListFrame props={props} query={query} onQuery={setQuery} onKeyDown={onKeyDown}>
      {lines.length === 0 ? (
        <Note>{t('git.page.noMatch')}</Note>
      ) : (
        <WindowedRows
          rows={rows}
          scroller={scroller}
          label={say(listTitle(model, list, item))}
          focus={focus}
          start={lines.findIndex(
            (line) => line.kind !== 'folder' && entryOf(line.file.path).selected,
          )}
        >
          {(index) => {
            const line = lines[index];
            switch (line?.kind) {
              case undefined:
                return null;
              case 'folder':
                return <FolderName line={line} />;
              case 'conflict':
                return (
                  <ConflictRow
                    isInList
                    file={line.file}
                    answer={{
                      isChosen: answers.accepted.has(line.file.path),
                      isReviewed: answers.marks.has(line.file.path),
                      onChange: canAnswer ? answers.onAccept : undefined,
                    }}
                    {...entryOf(line.file.path)}
                  />
                );
              case 'file':
                return (
                  <OutsideRow
                    isInFolder
                    file={line.file}
                    answer={{
                      isChosen: answers.included.has(line.file.path),
                      isReviewed: answers.marks.has(line.file.path),
                      onChange: canAnswer ? answers.onInclude : undefined,
                    }}
                    {...entryOf(line.file.path)}
                  />
                );
            }
          }}
        </WindowedRows>
      )}
    </ListFrame>
  );
}
