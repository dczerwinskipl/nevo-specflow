import { useState } from 'react';
import type { RowName } from '../model/rows';

/** Which rows show their list in place. */
export interface OpenRows {
  /** The row whose list has what stands beside the page. */
  readonly held: RowName | undefined;
  readonly isOpen: (row: RowName) => boolean;
  readonly onToggle: (row: RowName, isOpen: boolean) => void;
}

/**
 * All rows start closed, but for two that open by themselves once: the one with what stands beside
 * the page, and the files outside a conflict when nothing else is left to answer. What the reader
 * did with a row stays, whatever the page reads after it.
 */
export function useOpenRows(
  held: RowName | undefined,
  {
    opensOutside,
    operationId = '',
  }: {
    readonly opensOutside: boolean;
    /** The files outside belong to one merge: the next one begins closed. */
    readonly operationId?: string | undefined;
  },
): OpenRows {
  const [chosen, setChosen] = useState<Readonly<Record<string, boolean>>>({});
  const keyOf = (row: RowName) => (row === 'outside' ? `${row}/${operationId}` : row);
  const opened = [held, opensOutside ? ('outside' as const) : undefined].flatMap((row) =>
    row && chosen[keyOf(row)] === undefined ? [keyOf(row)] : [],
  );
  if (opened.length > 0) {
    setChosen({ ...chosen, ...Object.fromEntries(opened.map((key) => [key, true])) });
  }

  return {
    held,
    isOpen: (row) => chosen[keyOf(row)] === true,
    onToggle: (row, isOpen) => setChosen({ ...chosen, [keyOf(row)]: isOpen }),
  };
}
