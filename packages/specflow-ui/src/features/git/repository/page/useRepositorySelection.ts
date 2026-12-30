import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import { commitHistoryStack } from '../../branch-update/CommitHistoryPanel';
import { changesStack } from '../../changes/changesStack';
import type { ListName, Selection } from '../address';
import { aboveThePage, listKey, listStack, notShownStack } from '../detail/stacks';
import { useShown } from '../detail/useShown';
import { isCompared, isFolded } from '../model/lists';
import { openPullOf, type PageFile, type RepositoryModel } from '../model/model';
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

const comparisonOf = (selection: Selection | 'loading' | undefined) => {
  if (selection === undefined || selection === 'loading') {
    return undefined;
  }

  const { show, item } = selection;

  return show === 'pull' || show === 'branch' ? { show, item } : undefined;
};

/** The first file is at the top anyway: going to it would take the focus as the page opens. */
function withoutPath(shown: Shown): Shown {
  if (shown.kind !== 'changes') {
    return shown;
  }

  const { initialPath: _first, ...params } = shown.params;

  return { ...shown, params };
}

/**
 * What the page opens with, once: reads that come later (the comparison of a large branch) or new
 * files do not take away what somebody already reads. When it is gone, the next one takes its place.
 */
function useFirstChoice(
  model: RepositoryModel,
  unread: PageReads['unread'],
  asked: Selection,
): Selection | 'loading' {
  const [first, setFirst] = useState<Selection | undefined>(undefined);
  const isAsked = (asked.show ?? asked.list) !== undefined;
  const next = selectionOf(isAsked ? asked : {}, model, unread);
  const kept = useShown(model, unread, first ?? 'loading', false);
  const isKept = first !== undefined && kept.kind !== 'gone' && kept.kind !== 'nothing';
  if (!isAsked && !isKept && next !== 'loading' && (!first || keyOf(first) !== keyOf(next))) {
    setFirst(next);
  }

  return !isAsked && isKept ? first : next;
}

/**
 * What is chosen on the page. Side by side the address says it, so a link or a reload opens the
 * same; on a phone a row or an address opens a screen over the page, whose Back returns to it.
 */
export function useRepositorySelection(
  model: RepositoryModel,
  { unread }: Pick<PageReads, 'unread'>,
  asked: Selection,
  onSelect: (selection: Selection) => void,
): RepositorySelection {
  const { supportsSplit: isSplit, measured, availableWidth } = useWorkspaceCapabilities();
  const stack = useSecondaryNavigation();
  const { pageWidth, hasRoomForList } = columnsFor(availableWidth);

  // On a phone: what waits to be opened over the page, a pressed row or an address not opened yet.
  const [pressed, setPressed] = useState<Selection | undefined>(undefined);
  const [answered, setAnswered] = useState<string | undefined>(undefined);
  const [isAbove, setAbove] = useState(false);
  const places = useListPlaces();
  const addressKey = keyOf(asked);
  const isAddress = (asked.show ?? asked.list) !== undefined && answered !== addressKey;
  const chosen = useFirstChoice(model, unread, asked);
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
  const asList = asked.list ?? (isLong && closed !== comparisonKey ? comparison?.show : undefined);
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
      void stack.open(changesStack, aboveThePage(shown.params));
    } else if (shown.kind === 'history') {
      void stack.open(commitHistoryStack, { specId });
    } else if (shown.kind === 'gone' || shown.kind === 'pull-unreadable') {
      void stack.open(notShownStack, { shown });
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

  const select = (next: Selection) => {
    // A commit opened from the history stands over the pane.
    if (stack.isOpen) {
      void stack.close();
    }

    setClosed(undefined);
    setReturnedFrom(undefined);
    onSelect(next);
  };

  const isAsked = (asked.show ?? asked.list) !== undefined;

  return {
    navigation: {
      selected: isSplit && selection !== 'loading' ? selection : undefined,
      beside,
      onShow: (next) => {
        if (!isSplit) {
          setPressed(next);
        } else {
          // A list opened by its name stands beside its first entry.
          select(!next.show && next.list ? { ...firstOfList(model, next.list), ...next } : next);
        }
      },
    },
    shown: isAsked ? shown : withoutPath(shown),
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
