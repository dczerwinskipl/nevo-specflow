import { useState } from 'react';
import {
  AppContent,
  AppWorkspaceBody,
  WorkspaceHeaderIdentity,
  defineSecondaryStack,
  useSecondaryNavigation,
  useSecondaryStack,
  type SecondaryData,
} from '@nevo/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { translateNow, useMessage } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import {
  readCheckoutAgain,
  refKey,
  refOf,
  type BranchRef,
  type NamedBranch,
} from '../../read-model';
import { commitHistoryStack } from '../../branch-update/CommitHistoryPanel';
import { ChangesViewer } from '../../changes/ChangesViewer';
import {
  changesStack,
  type ChangesScreenData,
  type ChangesStackParams,
} from '../../changes/changesStack';
import type { ListName, Selection } from '../address';
import { FullList } from '../list/FullList';
import { listCount, listTitle } from '../list/listOf';
import { useFileReviews } from '../merge/FileReview';
import { ShowNextFile, mergePartsOf } from '../merge/MergeFileParts';
import { isCommitList } from '../model/lists';
import { modelOf, type BranchModel, type ListedBranch } from '../model/model';
import { shownFor, type SelectionReads } from '../model/selection';
import { useNamedBranchReads, useRepositoryReads } from '../reads/useRepositoryReads';
import { useListPlace } from '../state/listPlace';
import { NotShown, ShownLoading, isNotThere, type NotThere } from './ShownState';
import { useSelectionTexts } from './useShown';

interface ListParams<Ref extends BranchRef = BranchRef> {
  /** Whose branch it is. */
  readonly of: Ref;
  readonly list: ListName;
}

export const listKey = ({ of, list }: ListParams) => `${refKey(of)}/${list}`;

interface ListData extends ListParams {
  readonly model: BranchModel;
  readonly unread: SelectionReads['unread'];
}

interface ListPages {
  list: Record<never, never>;
}

function useOwnListData(params: ListParams<string>): SecondaryData<ListData> {
  const { reads, unread } = useRepositoryReads(params.of);

  return { status: 'ready', data: { ...params, model: modelOf(reads), unread } };
}

interface NamedListParams extends ListParams<NamedBranch> {
  readonly listed: ListedBranch;
}

function useNamedListData({ listed, ...params }: NamedListParams): SecondaryData<ListData> {
  const { reads, unread } = useNamedBranchReads(params.of, listed);

  return { status: 'ready', data: { ...params, model: modelOf(reads), unread } };
}

function ListHeader({ data: { model, list } }: { readonly data: ListData }) {
  const say = useMessage();
  const count = listCount(model, list);
  const title = say(listTitle(model, list));

  return (
    <WorkspaceHeaderIdentity
      headingLevel={2}
      icon={isCommitList(list) ? productIcons.commit : productIcons.changes}
      title={count === undefined ? title : `${title} (${String(count)})`}
    />
  );
}

function ListScreen({ data: { of, model, unread, list } }: { readonly data: ListData }) {
  const stack = useSecondaryStack<ListPages>();
  const place = useListPlace(listKey({ of, list }));
  const texts = useSelectionTexts(model);

  return (
    <AppContent className="w-full">
      <AppWorkspaceBody scroll="area">
        <FullList
          model={model}
          list={list}
          isComparing={unread.has('comparison')}
          selected={undefined}
          query={place.query}
          onShow={(next, { query, commit }) => {
            place.leave(query);
            const shown = shownFor(next, model, { unread, commit, texts });
            if (shown.kind === 'changes') {
              openAboveThePage(
                (above, params) => stack.navTo(above, params),
                model,
                next,
                shown.params,
              );
            } else if (shown.kind === 'history') {
              void stack.navTo(commitHistoryStack, { of });
            } else if (isNotThere(shown)) {
              void stack.navTo(notShownStack, { of, shown });
            }
          }}
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** The same screen, whoever's branch it is: only its reads differ. */
const listScreen = {
  initial: 'list',
  screens: {
    list: {
      get title() {
        return translateNow('git.page.wholeList');
      },
      header: ListHeader,
      component: ListScreen,
    },
  },
} as const;

const ownListStack = defineSecondaryStack<ListParams<string>, ListData, ListPages>({
  ...listScreen,
  id: 'repository-list',
  instanceId: ({ list }) => list,
  useData: useOwnListData,
});

const namedListStack = defineSecondaryStack<NamedListParams, ListData, ListPages>({
  ...listScreen,
  id: 'repository-branch-list',
  instanceId: ({ list }) => list,
  useData: useNamedListData,
});

/** A list of commits, or of names without their changes, as a screen of its own on a phone (`overThePage`). */
export function openList(
  stack: ReturnType<typeof useSecondaryNavigation>,
  { ref: of, isIntegration }: BranchModel,
  list: ListName,
): void {
  void (typeof of === 'string'
    ? stack.open(ownListStack, { of, list })
    : stack.open(namedListStack, { of, list, listed: { isIntegration } }));
}

function NotShownHeader() {
  const { t } = useTranslation();

  return <WorkspaceHeaderIdentity headingLevel={2} title={t('git.changes.title')} />;
}

interface NotShownParams {
  readonly of: BranchRef;
  readonly shown: NotThere;
}

function NotShownScreen({ data: { of, shown } }: { readonly data: NotShownParams }) {
  const client = useQueryClient();
  const stack = useSecondaryNavigation();

  return (
    <AppContent className="w-full">
      <AppWorkspaceBody>
        <NotShown
          of={of}
          shown={shown}
          // The page under it shows what the read brings, and its row opens it.
          onReadAgain={() => {
            void readCheckoutAgain(client, of);
            void stack.close();
          }}
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** What an address asked for on a phone and cannot be shown; under it stands the page. */
export const notShownStack = defineSecondaryStack<
  NotShownParams,
  NotShownParams,
  { state: Record<never, never> }
>({
  id: 'repository-not-shown',
  initial: 'state',
  useData: (params) => ({ status: 'ready', data: params }),
  screens: {
    state: {
      get title() {
        return translateNow('git.changes.title');
      },
      header: NotShownHeader,
      component: NotShownScreen,
    },
  },
});

function MergeFilesScreen({ data }: { readonly data: ChangesScreenData }) {
  const client = useQueryClient();
  const reviews = useFileReviews();
  // The next file can be of the other list: Back leads to where the first was opened.
  const [file, setFile] = useState<Selection>(() => ({
    show: data.identity.kind === 'conflict' ? 'conflict' : 'outside',
    ...(data.initialPath === undefined ? {} : { item: data.initialPath }),
  }));
  const shown = reviews?.shown(file);
  if (shown?.kind !== 'changes') {
    return shown && isNotThere(shown) ? (
      <NotShown
        of={refOf(data.source)}
        shown={shown}
        onReadAgain={() => void readCheckoutAgain(client, refOf(data.source))}
      />
    ) : (
      <ShownLoading />
    );
  }

  return (
    <ShowNextFile value={setFile}>
      <ChangesViewer
        {...shown.params}
        chrome={data.chrome}
        openKey={file}
        hostParts={mergePartsOf(shown.params.source)}
      />
    </ShowNextFile>
  );
}

/** The files of a merge that waits, as the merge has them now: the review goes on under them. */
const mergeFilesStack = defineSecondaryStack<
  ChangesStackParams,
  ChangesScreenData,
  { changes: Record<never, never> }
>({
  ...changesStack,
  id: 'repository-merge-files',
  screens: {
    changes: {
      ...changesStack.screens.changes,
      get title() {
        return changesStack.screens.changes.title;
      },
      component: MergeFilesScreen,
    },
  },
});

/** `open`: over the page, or over the list that the file or the commit was chosen in. */
export function openAboveThePage(
  open: (
    above: typeof changesStack | typeof mergeFilesStack,
    params: ChangesStackParams,
  ) => unknown,
  { merge }: Pick<BranchModel, 'merge'>,
  { show }: Selection,
  params: ChangesStackParams,
) {
  void open(
    merge && (show === 'conflict' || show === 'outside') ? mergeFilesStack : changesStack,
    params,
  );
}
