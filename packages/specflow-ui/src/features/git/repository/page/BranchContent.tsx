import { useEffect, useRef, type ReactNode } from 'react';
import { NoChanges } from '../detail/ShownState';
import { FullList } from '../list/FullList';
import { areOutsideNext } from '../model/merge';
import { rowOf } from '../model/rows';
import { nothingOf } from '../model/selection';
import type { PageNavigation } from '../sections/navigation';
import { RepositorySections, type SectionParts } from '../sections/RepositorySections';
import type { BranchPageState } from './branchPageState';
import type { OpenList, RepositorySelection } from './repositorySelection';
import { useOpenRows } from './useOpenRows';
import { usePageFocus } from './usePageFocus';

interface Props {
  readonly page: BranchPageState;
  readonly selection: RepositorySelection;
}

const ListInFull = ({
  page: { model, unread },
  selection: { navigation },
  list: { name, isBeside, onShow, onBack },
}: Props & { readonly list: OpenList }) => (
  <FullList
    key={name}
    model={model}
    list={name}
    isComparing={unread.has('comparison')}
    selected={navigation.selected}
    onShow={onShow}
    onBack={isBeside ? undefined : onBack}
    isBeside={isBeside}
  />
);

/** The page's own column: its sections, or one of their lists in full in their place. */
export function BranchContent({
  page,
  selection,
  parts,
  dialogs,
}: Props & {
  readonly parts: SectionParts;
  /** What the actions of the page ask before they start. */
  readonly dialogs?: (
    onCloseAutoFocus: ReturnType<typeof usePageFocus>['onCloseAutoFocus'],
    navigation: PageNavigation,
  ) => ReactNode;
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
        update?.view?.kind === 'merge' &&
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

    // The row that opened it.
    const opener = root.current?.querySelector<HTMLElement>(
      `button[data-opens-list="${from}"], [data-opens-list="${from}"] button`,
    );
    const section =
      opener?.closest('[data-repository-section]') ??
      root.current?.querySelector(`[data-repository-section="${from}"]`);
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
          parts={parts}
          noChanges={
            selection.isSplit ? undefined : <NoChanges of={model.ref} shown={nothingOf(model)} />
          }
          onCloseAutoFocus={onCloseAutoFocus}
        />
      )}
      {dialogs?.(onCloseAutoFocus, navigation)}
    </div>
  );
}

/** Between the page and the changes, on a very wide screen. */
export const RepositoryListBeside = (props: Props) =>
  props.selection.list?.isBeside ? <ListInFull {...props} list={props.selection.list} /> : null;
