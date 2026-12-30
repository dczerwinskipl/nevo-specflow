import { useEffect, useRef } from 'react';
import { NothingYet } from '../detail/ShownState';
import { FullList } from '../list/FullList';
import type { RegisteredCheckout } from '../sections/Details';
import { PageDialogs } from '../sections/PageDialogs';
import { RepositorySections } from '../sections/RepositorySections';
import { usePageFocus } from './usePageFocus';
import type { RepositoryPageState } from './useRepositoryPage';
import type { OpenList, RepositorySelection } from './useRepositorySelection';

interface Props {
  readonly page: RepositoryPageState;
  readonly selection: RepositorySelection;
}

const ListInFull = ({
  page: { model },
  selection: { navigation },
  list: { name, isBeside, item, compared, onShow, onBack },
}: Props & { readonly list: OpenList }) => (
  <FullList
    key={`${name}/${item ?? ''}`}
    model={model}
    list={name}
    item={item}
    compared={compared}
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
  const { onClickCapture, onCloseAutoFocus } = usePageFocus(root, page.model.merge !== undefined);
  const list = selection.list?.isBeside ? undefined : selection.list;
  const from = list ? undefined : selection.returnedFrom;
  useEffect(() => {
    if (!from) {
      return;
    }

    // The row that opened it; a comparison is opened by the row of its section that is chosen.
    const opener = root.current?.querySelector<HTMLElement>(
      `button[data-opens-list="${from}"], [data-opens-list="${from}"] button`,
    );
    const section =
      opener?.closest('[data-repository-section]') ??
      root.current?.querySelector(
        `[data-repository-section="${from === 'pull' ? 'pulls' : from}"]`,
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
          navigation={selection.navigation}
          registered={registered}
          nothingYet={selection.isSplit ? undefined : <NothingYet />}
        />
      )}
      <PageDialogs page={page} title={title} onCloseAutoFocus={onCloseAutoFocus} />
    </div>
  );
}

/** Between the page and the changes, on a very wide screen. */
export const RepositoryListBeside = (props: Props) =>
  props.selection.list?.isBeside ? <ListInFull {...props} list={props.selection.list} /> : null;
