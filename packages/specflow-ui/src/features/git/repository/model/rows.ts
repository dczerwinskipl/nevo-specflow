import type { ListName, Selection } from '../address';
import { currentPullOf, type BranchModel } from './model';

/** The rows of the page that open their list in place. */
export type RowName = 'uncommitted' | 'unpushed' | 'origin' | 'incoming' | 'outside' | 'earlier';

/** The rows of the branch's state that have something in them, in the order of the page. */
export function stateRows(
  { fileCount, unpushed, origin, incoming }: BranchModel,
  {
    outdated,
    isPushShown,
    isUpdated = true,
  }: {
    /** Lists of before the page's last operation: not shown as if they still waited. */
    readonly outdated: ReadonlySet<'unpushed' | 'origin' | 'incoming'>;
    /** Also a branch that the remote has at an older commit, although none of its commits is new. */
    readonly isPushShown: boolean;
    /** Whether an update can still follow; to a branch that is only closed nobody brings commits. */
    readonly isUpdated?: boolean;
  },
): readonly ('uncommitted' | 'unpushed' | 'origin' | 'incoming')[] {
  return [
    ...(fileCount > 0 ? (['uncommitted'] as const) : []),
    ...(unpushed.total > 0 || isPushShown ? (['unpushed'] as const) : []),
    ...(origin.total > 0 ? (['origin'] as const) : []),
    ...(incoming.total > 0 && isUpdated ? (['incoming'] as const) : []),
  ].filter((row) => row === 'uncommitted' || !outdated.has(row));
}

const COMMIT_ROWS = ['unpushed', 'origin', 'incoming'] as const;

/** The row whose list has what stands beside the page; `undefined`: another part of the page has it. */
export function rowOf(
  model: BranchModel,
  { show, item }: Selection,
  /** The full list it was chosen in: the page itself knows only its first commits. */
  from?: ListName,
): RowName | undefined {
  switch (show) {
    case 'uncommitted':
      return model.files.length > 0 ? show : undefined;
    case 'unpushed':
    case 'origin':
    case 'incoming':
    case 'outside':
      return show;
    // Before an update the files that would conflict are known, and they are in what it brings.
    case 'conflict':
      return model.merge ? undefined : 'incoming';
    case 'commit':
      return (
        COMMIT_ROWS.find((name) => model[name].first.some(({ sha }) => sha === item)) ??
        COMMIT_ROWS.find((name) => name === from)
      );
    case 'pull':
      return item !== undefined && item !== String(currentPullOf(model)?.number)
        ? 'earlier'
        : undefined;
    default:
      return undefined;
  }
}
