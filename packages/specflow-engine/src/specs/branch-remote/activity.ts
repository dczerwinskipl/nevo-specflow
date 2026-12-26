import type { BranchUpdateTarget } from '../branch-update';

/** The checkouts whose branch this process is pushing, by their verified root. */
const pushing = new Set<string>();

export function isPushing(target: Pick<BranchUpdateTarget, 'root'>): boolean {
  return pushing.has(target.root);
}

/** Runs `push` as the only push of the checkout in this process, or `busy()` while another runs. */
export async function whilePushing<T>(
  target: Pick<BranchUpdateTarget, 'root'>,
  push: () => Promise<T>,
  busy: () => Error,
): Promise<T> {
  if (pushing.has(target.root)) {
    throw busy();
  }

  pushing.add(target.root);
  try {
    return await push();
  } finally {
    pushing.delete(target.root);
  }
}
