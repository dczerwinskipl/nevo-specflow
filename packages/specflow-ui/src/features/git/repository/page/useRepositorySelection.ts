import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import { commitHistoryStack } from '../../branch-update/CommitHistoryPanel';
import { isSameSelection, type ListName, type Selection } from '../address';
import { listKey, listStack, notShownStack, openAboveThePage } from '../detail/stacks';
import { isNotThere } from '../detail/ShownState';
import { useShown } from '../detail/useShown';
import { isCommitList } from '../model/lists';
import { canOpen, type RepositoryModel } from '../model/model';
import type { MergeFile } from '../model/review';
import { firstOfList, longListOf, selectionOf, withoutFileList } from '../model/selection';
import type { PageReads } from '../reads/useRepositoryReads';
import { useListPlaces } from '../state/listPlace';
import { columnsFor } from './columns';
import type { RepositorySelection } from './repositorySelection';

const keyOf = ({ show, item, file, list }: Selection) => JSON.stringify([show, item, file, list]);

const NOTHING: Selection = {};

const isOfFiles = ({ show, list }: Selection) =>
  show === 'conflict' || show === 'outside' || (!show && !!list && !isCommitList(list));

/** Over the page of a phone: what an address shows, also one that names the list it was chosen in. */
function overThePage(asked: Selection, model: RepositoryModel): Selection {
  const { list, ...shown } = withoutFileList(asked, model);

  return shown.show ? shown : { list };
}

/**
 * What the page opens with, once: reads that come later (the comparison of a large branch) or new
 * files do not take away what somebody already reads. When it is gone, the next one takes its place.
 */
function useFirstChoice(
  model: RepositoryModel,
  unread: PageReads['unread'],
  asked: Selection,
  ofMerge: MergeFile | undefined,
  /** Another one begins anew. */
  episode: number,
): Selection | 'loading' {
  const [{ first: last, of }, setLast] = useState<{ first?: Selection; of: number }>({
    of: episode,
  });
  const first = of === episode ? last : undefined;
  const isAsked = (asked.show ?? asked.list) !== undefined;
  const next = selectionOf(isAsked ? asked : {}, model, unread, ofMerge);
  const kept = useShown(model, unread, first ?? 'loading');
  const isKept = first !== undefined && kept.kind !== 'gone' && kept.kind !== 'nothing';
  if (!isAsked && !isKept && next !== 'loading' && (!first || keyOf(first) !== keyOf(next))) {
    setLast({ first: next, of: episode });
  }

  return !isAsked && isKept ? first : next;
}

/**
 * An update that the reader started, finished or aborted on this page leaves what was chosen behind
 * once: after it the page opens as anew, on the first file to solve or on the merge commit. Nothing
 * that happens in the background does so, nor one that was answered before the page was opened.
 */
function useAnswerOfUpdate(updated: PageReads['updated'], address: string) {
  const [state, setState] = useState<{
    of: number;
    episode: number;
    /** The address of before, until it is cleared. */
    left?: string | undefined;
  }>({ of: updated.at, episode: 0 });
  if (updated.isRead && updated.at !== state.of) {
    setState({ of: updated.at, episode: state.episode + 1, left: address });
  } else if (state.left !== undefined && state.left !== address) {
    setState({ ...state, left: undefined });
  }

  return { episode: state.episode, isLeft: state.left === address };
}

/**
 * What is chosen on the page. Side by side the address says it, so a link or a reload opens the
 * same; on a phone a row or an address opens a screen over the page, whose Back returns to it.
 */
export function useRepositorySelection(
  model: RepositoryModel,
  {
    unread,
    updated,
    firstOfMerge,
  }: Pick<PageReads, 'unread' | 'updated'> & {
    /** Of an open merge, the file that needs somebody first. */
    readonly firstOfMerge?: MergeFile | undefined;
  },
  inAddress: Selection,
  onSelect: (selection: Selection) => void,
): RepositorySelection {
  const { supportsSplit: isSplit, measured, availableWidth } = useWorkspaceCapabilities();
  const stack = useSecondaryNavigation();
  const { pageWidth, hasRoomForList } = columnsFor(availableWidth);

  const { episode, isLeft } = useAnswerOfUpdate(updated, keyOf(inAddress));
  const asked = isLeft ? NOTHING : inAddress;
  const opened = withoutFileList(asked, model);

  // On a phone: what waits to be opened over the page, a pressed row or an address not opened yet.
  const [pressed, setPressed] = useState<Selection | undefined>(undefined);
  const [answered, setAnswered] = useState<string | undefined>(undefined);
  const [isAbove, setAbove] = useState(false);
  const places = useListPlaces();
  const addressKey = keyOf(asked);
  const isAddress = (asked.show ?? asked.list) !== undefined && answered !== addressKey;
  const chosen = useFirstChoice(model, unread, opened, firstOfMerge, episode);
  const wanted = pressed ?? (isAddress ? asked : undefined);
  const above = !isSplit && wanted ? overThePage(wanted, model) : undefined;
  const selection = isSplit ? chosen : above?.show ? selectionOf(above, model, unread) : 'loading';

  const [returnedFrom, setReturnedFrom] = useState<ListName | undefined>(undefined);
  const beside =
    isSplit && hasRoomForList
      ? (opened.list ?? (selection === 'loading' ? undefined : longListOf(model, selection)))
      : undefined;
  const list = isSplit ? (beside ?? opened.list) : undefined;
  const shown = useShown(model, unread, selection);

  const { show, item, file }: Selection = selection === 'loading' ? {} : selection;
  // The row of what is chosen, pressed again, leads to its beginning again.
  const [again, setAgain] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one choice is one object
  const openKey = useMemo(() => ({}), [show, item, file, again]);

  /** Opens what is wanted over the page, once it is known which screen that is. */
  const openAbove = useEffectEvent(() => {
    if (!above) {
      return;
    }

    const { specId } = model;
    setPressed(undefined);
    setAnswered(addressKey);
    setAbove(true);
    if (above.list) {
      const params = { specId, list: above.list };
      // From the page a list opens anew; it keeps its place only for what is opened over it.
      places.remove(listKey(params));
      void stack.open(listStack, params);
    } else if (shown.kind === 'changes') {
      openAboveThePage((screen, params) => stack.open(screen, params), model, above, shown.params);
    } else if (shown.kind === 'history') {
      void stack.open(commitHistoryStack, { specId });
    } else if (isNotThere(shown)) {
      void stack.open(notShownStack, { specId, shown });
    }
  });
  // Which screen a list or a file of a merge opens is known with the files on the disk.
  const isScreenKnown =
    wanted !== undefined &&
    !(unread.has('files') && isOfFiles(wanted)) &&
    (above?.list !== undefined || shown.kind !== 'loading');
  const isWanted = measured && !isSplit && isScreenKnown;
  useEffect(() => {
    if (isWanted) {
      openAbove();
    }
  }, [isWanted, pressed, addressKey]);

  // The workspace became wide enough for both: the page has its own pane, which shows the choice.
  const closeAbove = useEffectEvent(() => {
    if (isAbove && isSplit) {
      setAbove(false);
      void stack.close();
    }
  });
  useEffect(() => closeAbove(), [isSplit]);

  const leave = useEffectEvent(() => {
    // The history can stand over the pane, not over the page of a phone.
    if (isSplit && stack.isOpen) {
      void stack.close();
    }

    setReturnedFrom(undefined);
    if (keyOf(inAddress) !== keyOf(NOTHING)) {
      onSelect(NOTHING);
    }
  });
  useEffect(() => {
    if (episode > 0) {
      leave();
    }
  }, [episode]);

  const select = (next: Selection) => {
    // A commit opened from the history stands over the pane.
    if (stack.isOpen) {
      void stack.close();
    }

    setReturnedFrom(undefined);
    if (selection !== 'loading' && isSameSelection(selection, next)) {
      setAgain(again + 1);
    }

    onSelect(next);
  };

  return {
    navigation: {
      isSplit,
      selected: isSplit && selection !== 'loading' ? selection : undefined,
      beside,
      from: list ?? returnedFrom,
      canOpen: (to) => canOpen(model, to),
      onShow: (to) => {
        const next = withoutFileList(to, model);
        if (!isSplit) {
          setPressed(next);
        } else {
          // A list opened by its name stands beside its first entry.
          select(
            !next.show && next.list && model.canView
              ? { ...firstOfList(model, next.list), ...next }
              : next,
          );
        }
      },
    },
    shown,
    openKey,
    list: list && {
      name: list,
      isBeside: beside !== undefined,
      onShow: select,
      onBack: () => {
        setReturnedFrom(list);
        onSelect({ show, item, file });
      },
    },
    returnedFrom,
    isSplit,
    pageWidth,
  };
}
