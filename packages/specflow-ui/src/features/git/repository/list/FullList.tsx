import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Skeleton } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import type { Selection } from '../address';
import { MergeFileList } from '../merge/MergeFileList';
import { isCommitList, isCompared } from '../model/lists';
import { canOpen } from '../model/model';
import { useCommitList } from '../reads/commitLists';
import { LabelRow } from '../sections/Row';
import { Note } from '../sections/Section';
import { CommitList } from './CommitList';
import { FileList, useFileList } from './FileList';
import { ListFrame, isChosen, type FullListProps } from './ListFrame';
import { filesOf, listTitle } from './listOf';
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
    <Files {...props} />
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
    onOpen: canOpen(model, to) ? () => onShow({ ...to, list }, { query }) : undefined,
  });

  return (
    <ListFrame props={props} query={query} onQuery={setQuery} onKeyDown={lines.onKeyDown}>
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
    </ListFrame>
  );
}
