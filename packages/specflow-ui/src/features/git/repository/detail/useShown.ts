import { useTranslation } from 'react-i18next';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import type { Selection } from '../address';
import { isWhole, type RepositoryModel } from '../model/model';
import {
  knownCommit,
  shownFor,
  type SelectionReads,
  type SelectionTexts,
  type Shown,
} from '../model/selection';
import { useNamedCommit, useRangeBase } from '../reads/commitLists';
import { commitTime } from '../times';

export function useSelectionTexts({ remote = '' }: RepositoryModel): SelectionTexts {
  const { t, i18n } = useTranslation();
  const now = useNow();

  return {
    unpushed: t('git.page.title.unpushed'),
    origin: t('git.page.title.origin', { remote }),
    commitDetail: ({ author, authoredAt }) =>
      `${author.name} · ${commitTime(authoredAt, now, i18n.language)}`,
  };
}

/** The changes a selection stands for, with the two reads that only some selections need. */
export function useShown(
  model: RepositoryModel,
  unread: SelectionReads['unread'],
  selection: Selection | 'loading',
  isListed: boolean,
): Shown {
  const { show, item }: Selection = selection === 'loading' ? {} : selection;
  const isKnown = knownCommit(model, item) !== undefined;
  const commit = useNamedCommit(
    model.specId,
    show === 'commit' && !isKnown && !unread.has('branch') ? item : undefined,
    { hasRemote: model.remote !== undefined },
  );
  const together =
    show === 'unpushed' || show === 'origin' || (show === 'incoming' && model.merge)
      ? model[show]
      : undefined;
  const isCut = together !== undefined && !isWhole(together);
  const base = useRangeBase(
    model.specId,
    together?.range ?? 'branch',
    isCut ? together.first[0]?.sha : undefined,
  );

  return shownFor(
    selection,
    model,
    { unread, commit, base, texts: useSelectionTexts(model) },
    isListed,
  );
}
