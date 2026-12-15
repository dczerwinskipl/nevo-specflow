import type { OperationListItem } from '../../../../shared/operations/operationList';
import type { OperationStepView } from '../../../../shared/operations/progress/progressState';

/**
 * What the Runtime's operation list records about this Create (`/api/specs/operations`): the
 * truth the page falls back on when its own memory is partial. The form only previews a branch
 * name (the generated key is not known before the reservation) and the live stream is gone after
 * a Runtime restart, so the real branch and the full checklist come from here.
 */
export interface CreateOperationRecord {
  /** The branch the reservation made (a new workspace), never a preview. */
  readonly branch?: string;
  readonly workspaceId?: string;
  readonly specId?: string;
  /** The Runtime's checklist of the operation (every step it plans, with its status). */
  readonly steps?: readonly OperationStepView[];
  /** The Create makes a new workspace. */
  readonly newWorkspace?: boolean;
  /** The Engine commits the scaffold: the checklist has that step. */
  readonly commits?: boolean;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  /** The stable failure or recovery code, when one is recorded. */
  readonly code?: string;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const stepStatuses: ReadonlySet<string> = new Set(['pending', 'running', 'done', 'skipped']);

/** The record of one Create from its list row; undefined for no row (or a row of another kind). */
export function createOperationRecord(
  row: OperationListItem | undefined,
): CreateOperationRecord | undefined {
  if (row?.kind !== 'specification-create') {
    return undefined;
  }

  const steps = row.steps?.filter((step) => stepStatuses.has(step.status)) as
    readonly OperationStepView[] | undefined;
  const kind = row.target?.workspaceKind;
  const branch = text(row.target?.branch);
  const workspaceId = text(row.target?.workspaceId);
  const specId = text(row.subject?.specId);

  return {
    ...(branch ? { branch } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(specId ? { specId } : {}),
    ...(steps?.length ? { steps } : {}),
    ...(kind ? { newWorkspace: kind === 'new-worktree' } : {}),
    ...(steps?.length
      ? { commits: steps.some((step) => step.id === 'committing-specification') }
      : {}),
    ...(row.startedAt ? { startedAt: row.startedAt } : {}),
    ...(row.finishedAt ? { finishedAt: row.finishedAt } : {}),
    ...(row.code ? { code: row.code } : {}),
  };
}
