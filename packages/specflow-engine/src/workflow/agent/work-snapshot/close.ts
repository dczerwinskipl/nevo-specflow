import { listRefs, updateRefs } from './git';
import { WORK_REF_ROOT, type WorkRefState } from './refs';

const STATES: readonly WorkRefState[] = ['discarded', 'restore-requested'];

/**
 * A successful Specification Close deletes the agents' discarded work of the Specification (ADR
 * 0037): every ref under `refs/nevo/discarded/<specId>/` and `refs/nevo/restore-requested/<specId>/`.
 * A failed Close keeps them. One `update-ref --stdin` transaction, each ref only while it holds the
 * value listed. Returns how many were deleted; never throws: a ref left behind is still listed and
 * can be dropped.
 */
export async function deleteSpecificationWorkRefs(root: string, specId: string): Promise<number> {
  try {
    const rows = (
      await Promise.all(
        STATES.map((state) => listRefs(root, `${WORK_REF_ROOT}/${state}/${specId}/`)),
      )
    ).flat();
    if (rows.length === 0) {
      return 0;
    }

    await updateRefs(
      root,
      rows.map((row) => ({ kind: 'delete' as const, ref: row.ref, sha: row.sha })),
      'nevo: specification closed',
    );

    return rows.length;
  } catch {
    return 0;
  }
}
