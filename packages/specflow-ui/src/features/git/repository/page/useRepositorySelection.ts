import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import { commitHistoryStack } from '../../branch-update/CommitHistoryPanel';
import type { ListName, Selection } from '../address';
import { listKey, listStack, notShownStack, openAboveThePage } from '../detail/stacks';
import { isNotThere } from '../detail/ShownState';
import { useShown } from '../detail/useShown';
import { isCompared, isFolded } from '../model/lists';
import { canOpen, openPullOf, type PageFile, type RepositoryModel } from '../model/model';
import type { MergeFile } from '../model/review';
import { firstOfList, longListOf, selectionOf, type Shown } from '../model/selection';
import { useSourceFiles } from '../reads/sourceFiles';
import type { PageReads } from '../reads/useRepositoryReads';
import type { PageNavigation } from '../sections/navigation';
import { useListPlaces } from '../state/listPlace';
import { columnsFor } from './columns';

/** A list in full, in the place of the sections or between them and the changes. */
export interface OpenList {
  readonly name: ListName;
  readonly isBeside: boolean;
  readonly item: string | undefined;
  readonly compared: readonly PageFile[] | undefined;
  readonly onShow: (next: Selection) => void;
  readonly onBack: () => void;
}

export interface RepositorySelection {
  readonly navigation: PageNavigation;
  readonly shown: Shown;
  readonly openKey: object;
  readonly list: OpenList | undefined;
  /** The list that was left by its way back: the reader stands again where it was opened. */
  readonly returnedFrom: ListName | undefined;
  /** The changes stand beside the page; otherwise they open over it. */
  readonly isSplit: boolean;
  readonly pageWidth: number;
}

const keyOf = ({ show, item, file, list }: Selection) => JSON.stringify([show, item, file, list]);

const NOTHING: Selection = {};

const comparisonOf = (selection: Selection | 'loading' | undefined) => {
  if (selection === undefined || selection === 'loading') {
    return undefined;
  }

  const { show, item } = selection;

  return show === 'pull' || show === 'branch' ? { show, item } : undefined;
};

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
  const kept = useShown(model, unread, first ?? 'loading', false);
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

  // On a phone: what waits to be opened over the page, a pressed row or an address not opened yet.
  const [pressed, setPressed] = useState<Selection | undefined>(undefined);
  const [answered, setAnswered] = useState<string | undefined>(undefined);
  const [isAbove, setAbove] = useState(false);
  const places = useListPlaces();
  const addressKey = keyOf(asked);
  const isAddress = (asked.show ?? asked.list) !== undefined && answered !== addressKey;
  const chosen = useFirstChoice(model, unread, asked, firstOfMerge, episode);
  const wanted = pressed ?? (isAddress ? chosen : undefined);
  const selection = isSplit ? chosen : (wanted ?? 'loading');

  // How many files a comparison has decides whether it opens with the list of them. On a phone those
  // of the pull request are read ahead, so that a press opens the right screen at once.
  const comparison = comparisonOf(selection);
  const pull = openPullOf(model);
  const whole = useShown(
    model,
    unread,
    comparison ?? (!isSplit && pull ? { show: 'pull', item: String(pull.number) } : 'loading'),
    false,
  );
  const { files, isFailed } = useSourceFiles(
    model.specId,
    whole.kind === 'changes' ? whole.params.source : undefined,
  );
  const isLong = comparison !== undefined && isFolded(files?.length ?? 0);

  // Closed by hand, the list of a comparison stays closed until something else is chosen.
  const [closed, setClosed] = useState<string | undefined>(undefined);
  const [returnedFrom, setReturnedFrom] = useState<ListName | undefined>(undefined);
  const comparisonKey = comparison && keyOf(comparison);
  // What the page chose itself does not take the place of the page: there it needs room beside it.
  const isListWanted = asked.show !== undefined || hasRoomForList;
  const asList =
    asked.list ??
    (isLong && isListWanted && closed !== comparisonKey ? comparison?.show : undefined);
  const beside =
    isSplit && hasRoomForList
      ? (asList ?? (selection === 'loading' ? undefined : longListOf(model, selection)))
      : undefined;
  const list = isSplit ? (beside ?? asList) : undefined;
  const shown = useShown(model, unread, selection, list !== undefined);

  const { show, item, file }: Selection = selection === 'loading' ? {} : selection;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one choice is one object
  const openKey = useMemo(() => ({}), [show, item, file]);

  /** Opens what is wanted over the page, once it is known which screen that is. */
  const openAbove = useEffectEvent(() => {
    if (wanted === undefined || wanted === 'loading') {
      return;
    }

    const { specId } = model;
    // Of a comparison it is the number of its files that decides, once there is one.
    const isWhole =
      comparison !== undefined && wanted.file === undefined && shown.kind === 'changes';
    if (!wanted.list && (shown.kind === 'loading' || (isWhole && !files && !isFailed))) {
      return;
    }

    setPressed(undefined);
    setAnswered(addressKey);
    setAbove(true);
    const name = wanted.list ?? (isLong && isWhole ? comparison.show : undefined);
    if (name) {
      const of = isCompared(name) ? wanted.item : undefined;
      const params = { specId, list: name, item: of };
      // From the page a list opens anew; it keeps its place only for what is opened over it.
      places.remove(listKey(params));
      void stack.open(listStack, params);
    } else if (shown.kind === 'changes') {
      openAboveThePage((above, params) => stack.open(above, params), model, wanted, shown.params);
    } else if (shown.kind === 'history') {
      void stack.open(commitHistoryStack, { specId });
    } else if (isNotThere(shown)) {
      void stack.open(notShownStack, { specId, shown });
    }
  });
  const isWanted = measured && !isSplit && wanted !== undefined;
  const isShownKnown = shown.kind !== 'loading';
  const areFilesRead = files !== undefined || isFailed;
  useEffect(() => {
    if (isWanted) {
      openAbove();
    }
  }, [isWanted, isShownKnown, areFilesRead, pressed, addressKey]);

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

    setClosed(undefined);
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

    setClosed(undefined);
    setReturnedFrom(undefined);
    onSelect(next);
  };

  return {
    navigation: {
      isSplit,
      selected: isSplit && selection !== 'loading' ? selection : undefined,
      beside,
      from: list ?? returnedFrom,
      canOpen: (to) => canOpen(model, to),
      onShow: (next) => {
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
      item: isCompared(list) ? item : undefined,
      compared: files,
      onShow: select,
      onBack: () => {
        setClosed(comparisonKey);
        setReturnedFrom(list);
        onSelect({ show, item, file });
      },
    },
    returnedFrom,
    isSplit,
    pageWidth,
  };
}
