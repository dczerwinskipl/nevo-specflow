import { useState } from 'react';
import {
  AppContent,
  AppWorkspaceBody,
  WorkspaceHeaderIdentity,
  defineSecondaryStack,
  useAppContentScrollOwner,
  useSecondaryNavigation,
  useSecondaryStack,
  type SecondaryData,
} from '@nevo/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { translateNow, useMessage } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import { readCheckoutAgain } from '../../read-model';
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
import { ReviewAfterFile, useFileReviews } from '../merge/FileReview';
import { isCommitList, isCompared } from '../model/lists';
import { modelOf, type PageFile, type RepositoryModel } from '../model/model';
import type { MergeFile } from '../model/review';
import { shownFor, type SelectionReads } from '../model/selection';
import { useSourceFiles } from '../reads/sourceFiles';
import { useRepositoryReads } from '../reads/useRepositoryReads';
import { useListPlace } from '../state/listPlace';
import { NotShown, ShownLoading, isNotThere, type NotThere } from './ShownState';
import { useSelectionTexts } from './useShown';

interface ListParams {
  readonly specId: string;
  readonly list: ListName;
  /** Of a comparison: which pull request, or which part of the branch. */
  readonly item?: string | undefined;
}

export const listKey = ({ specId, list, item = '' }: ListParams) => `${specId}/${list}/${item}`;

interface ListData extends ListParams {
  readonly model: RepositoryModel;
  readonly unread: SelectionReads['unread'];
  readonly compared: readonly PageFile[] | undefined;
}

interface ListPages {
  list: Record<never, never>;
}

/** Only the files of the source are asked for, not how it is called. */
const NO_TEXTS = { unpushed: '', origin: '', commitDetail: () => '' };

function useListData(params: ListParams): SecondaryData<ListData> {
  const { reads, unread } = useRepositoryReads(params.specId);
  const model = modelOf(reads);
  const { list, item } = params;
  const whole = isCompared(list)
    ? shownFor({ show: list, item }, model, { unread, texts: NO_TEXTS }, false)
    : undefined;
  const { files } = useSourceFiles(
    params.specId,
    whole?.kind === 'changes' ? whole.params.source : undefined,
  );

  return { status: 'ready', data: { ...params, model, unread, compared: files } };
}

function ListHeader({ data: { model, list, item, compared } }: { readonly data: ListData }) {
  const say = useMessage();
  const count = listCount(model, list, compared);
  const title = say(listTitle(model, list, item));

  return (
    <WorkspaceHeaderIdentity
      headingLevel={2}
      icon={isCommitList(list) ? productIcons.commit : productIcons.changes}
      title={count === undefined ? title : `${title} (${String(count)})`}
    />
  );
}

function ListScreen({
  data: { specId, model, unread, list, item, compared },
}: {
  readonly data: ListData;
}) {
  const stack = useSecondaryStack<ListPages>();
  const place = useListPlace(listKey({ specId, list, item }));
  const texts = useSelectionTexts(model);

  return (
    <AppContent className="w-full">
      <AppWorkspaceBody scroll="area">
        <FullList
          model={model}
          list={list}
          item={item}
          compared={compared}
          isComparing={unread.has('comparison')}
          selected={undefined}
          query={place.query}
          onShow={(next, { query, commit }) => {
            place.leave(query);
            const shown = shownFor(next, model, { unread, commit, texts }, true);
            if (shown.kind === 'changes') {
              openAboveThePage(
                (above, params) => stack.navTo(above, params),
                model,
                next,
                shown.params,
              );
            } else if (shown.kind === 'history') {
              void stack.navTo(commitHistoryStack, { specId });
            } else if (isNotThere(shown)) {
              void stack.navTo(notShownStack, { specId, shown });
            }
          }}
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** A list of the page as a screen of its own, on a phone: Back returns to the page. */
export const listStack = defineSecondaryStack<ListParams, ListData, ListPages>({
  id: 'repository-list',
  initial: 'list',
  instanceId: ({ list, item = '' }) => `${list}/${item}`,
  useData: useListData,
  screens: {
    list: {
      get title() {
        return translateNow('git.page.wholeList');
      },
      header: ListHeader,
      component: ListScreen,
    },
  },
});

function NotShownHeader() {
  const { t } = useTranslation();

  return <WorkspaceHeaderIdentity headingLevel={2} title={t('git.changes.title')} />;
}

interface NotShownParams {
  readonly specId: string;
  readonly shown: NotThere;
}

function NotShownScreen({ data: { specId, shown } }: { readonly data: NotShownParams }) {
  const client = useQueryClient();
  const stack = useSecondaryNavigation();

  return (
    <AppContent className="w-full">
      <AppWorkspaceBody>
        <NotShown
          shown={shown}
          // The page under it shows what the read brings, and its row opens it.
          onReadAgain={() => {
            void readCheckoutAgain(client, specId);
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

/** The viewer as a screen over the page, with the page's own way of showing it. */
const aboveThePage = (params: ChangesStackParams): ChangesStackParams => ({
  ...params,
  namedByHost: true,
  splitByDefault: true,
});

/** One file of the merge, as `openAboveThePage` was asked for it. */
const fileOf = ({ source, identity }: ChangesStackParams): MergeFile => ({
  show: identity.kind === 'conflict' ? 'conflict' : 'outside',
  item: ('paths' in source ? source.paths?.[0] : undefined) ?? '',
});

function MergeFileScreen({ data }: { readonly data: ChangesScreenData }) {
  const client = useQueryClient();
  const reviews = useFileReviews();
  const scroller = useAppContentScrollOwner()?.element;
  // The next file takes the place of the last one: Back leads to where the first was opened.
  const [file, setFile] = useState(() => fileOf(data));
  const shown = reviews?.shown(file);
  if (shown?.kind !== 'changes') {
    return shown && isNotThere(shown) ? (
      <NotShown
        shown={shown}
        onReadAgain={() => void readCheckoutAgain(client, data.source.specId)}
      />
    ) : (
      <ShownLoading />
    );
  }

  return (
    <ChangesViewer
      {...aboveThePage(shown.params)}
      chrome={data.chrome}
      openKey={file}
      afterFiles={(files) => (
        <ReviewAfterFile
          file={file}
          files={files}
          onNext={(next) => {
            setFile(next);
            scroller?.scrollTo({ top: 0 });
          }}
        />
      )}
    />
  );
}

/** The files of a merge that waits, one after another in one screen: what was read is marked there. */
const mergeFileStack = defineSecondaryStack<
  ChangesStackParams,
  ChangesScreenData,
  { changes: Record<never, never> }
>({
  ...changesStack,
  id: 'repository-merge-file',
  screens: {
    changes: {
      ...changesStack.screens.changes,
      get title() {
        return changesStack.screens.changes.title;
      },
      component: MergeFileScreen,
    },
  },
});

/** `open`: over the page, or over the list that the file or the commit was chosen in. */
export function openAboveThePage(
  open: (above: typeof changesStack | typeof mergeFileStack, params: ChangesStackParams) => unknown,
  { merge }: RepositoryModel,
  { show, item }: Selection,
  params: ChangesStackParams,
) {
  const isMergeFile = merge && item !== undefined && (show === 'conflict' || show === 'outside');
  void open(isMergeFile ? mergeFileStack : changesStack, aboveThePage(params));
}
