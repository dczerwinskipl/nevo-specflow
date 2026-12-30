import { useEffect, useRef } from 'react';
import { NothingYet } from '../detail/ShownState';
import { FullList } from '../list/FullList';
import { areOutsideNext } from '../model/merge';
import { rowOf } from '../model/rows';
import type { RegisteredCheckout } from '../sections/Details';
import { PageDialogs } from '../sections/PageDialogs';
import { RepositorySections } from '../sections/RepositorySections';
import { useOpenRows } from './useOpenRows';
import { usePageFocus } from './usePageFocus';
import type { RepositoryPageState } from './useRepositoryPage';
import type { OpenList, RepositorySelection } from './useRepositorySelection';

interface Props {
  readonly page: RepositoryPageState;
  readonly selection: RepositorySelection;
}

const ListInFull = ({
  page: { model, unread },
  selection: { navigation },
  list: { name, isBeside, item, compared, onShow, onBack },
}: Props & { readonly list: OpenList }) => (
  <FullList
    key={`${name}/${item ?? ''}`}
    model={model}
    list={name}
    item={item}
    compared={compared}
    isComparing={unread.has('comparison')}
    selected={navigation.selected}
    onShow={onShow}
    onBack={isBeside ? undefined : onBack}
    isBeside={isBeside}
  />
);

/** The page's own column: its sections, or one of their lists in full in their place. */
export function RepositoryContent({
  page,
  selection,
  registered,
  title,
}: Props & {
  readonly registered: RegisteredCheckout;
  /** Of the Specification. */
  readonly title: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const { model, update } = page;
  const { navigation } = selection;
  const { onClickCapture, onCloseAutoFocus } = usePageFocus(root, model.merge !== undefined);
  const rows = useOpenRows(
    navigation.selected && rowOf(model, navigation.selected, navigation.from),
    {
      opensOutside:
        model.merge !== undefined &&
        update.view?.kind === 'merge' &&
        areOutsideNext(model.merge, update.view),
      operationId: model.merge?.operationId,
    },
  );
  const list = selection.list?.isBeside ? undefined : selection.list;
  const from = list ? undefined : selection.returnedFrom;
  useEffect(() => {
    if (!from) {
      return;
    }

    // The row that opened it; a comparison is opened by the row that is chosen, without a list of
    // its own on the page.
    const name = from === 'branch' ? 'history' : from;
    const opener = root.current?.querySelector<HTMLElement>(
      `button[data-opens-list="${name}"], [data-opens-list="${name}"] button`,
    );
    const section =
      opener?.closest('[data-repository-section]') ??
      root.current?.querySelector(
        `[data-repository-section="${name === 'pull' ? 'pulls' : name}"]`,
      );
    const row =
      section?.querySelector<HTMLElement>('[aria-current="true"]') ??
      opener ??
      section?.querySelector<HTMLElement>('button:not(:disabled)');
    row?.focus();
  }, [from]);

  return (
    <div ref={root} onClickCapture={onClickCapture}>
      {list ? (
        <ListInFull page={page} selection={selection} list={list} />
      ) : (
        <RepositorySections
          page={page}
          navigation={navigation}
          rows={rows}
          registered={registered}
          nothingYet={selection.isSplit ? undefined : <NothingYet />}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      )}
      <PageDialogs page={page} title={title} onCloseAutoFocus={onCloseAutoFocus} />
    </div>
  );
}

/** Between the page and the changes, on a very wide screen. */
export const RepositoryListBeside = (props: Props) =>
  props.selection.list?.isBeside ? <ListInFull {...props} list={props.selection.list} /> : null;
