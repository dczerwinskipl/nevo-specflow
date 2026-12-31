import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { WindowedRows, type RowFocus, type WindowedRow } from '../../../../shared/windowed-list';
import { useListScroller } from '../../repository/list/useListScroller';
import { dayText } from '../../repository/times';
import { branchFacts } from '../model/branchFacts';
import type { BranchEntry } from '../model/branchWork';
import { ListRow, useRowShape } from './ListRow';

/** The Branch page of a Specification; no other branch has a page yet. */
export const branchPage = (specId: string | undefined) =>
  specId === undefined
    ? undefined
    : ({
        to: '/specs/$specId/repository',
        params: { specId },
        search: { collection: 'current' },
      } as const);

/** Keep `entries` while they are the same. */
export function useBranchLines(entries: readonly BranchEntry[]): readonly WindowedRow[] {
  const { height } = useRowShape();

  return useMemo(
    () => entries.map(({ branch }) => ({ key: branch.name, height })),
    [entries, height],
  );
}

/** Branches, one line each; of a thousand only those near the visible part are there. */
export function BranchRows({
  entries,
  rows,
  remote,
  label,
  focus,
}: {
  readonly entries: readonly BranchEntry[];
  /** From {@link useBranchLines}, of the same entries. */
  readonly rows: readonly WindowedRow[];
  readonly remote: string;
  readonly label: string;
  readonly focus?: RowFocus | undefined;
}) {
  const { i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const scroller = useListScroller();

  return (
    <WindowedRows rows={rows} scroller={scroller} label={label} focus={focus}>
      {(index) => {
        const entry = entries[index];

        if (!entry) {
          return null;
        }

        const { name } = entry.branch;
        const state = branchFacts(entry, remote).map(say).join(' · ');

        return (
          <ListRow
            name={name}
            title={state ? `${name}\n${state}` : name}
            state={state}
            date={dayText(entry.branch.committedAt, now, i18n.language)}
            to={branchPage(entry.specId)}
          />
        );
      }}
    </WindowedRows>
  );
}
