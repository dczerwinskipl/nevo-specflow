import type { BranchTarget } from '../branch-update';

/** What this process is pushing: the verified roots of checkouts, and branches by their names. */
const pushing = new Set<string>();

/** A branch by its name is also the one of its checkout, where a push of a Specification can run. */
const keysOf = ({ root, named }: BranchTarget): readonly string[] => {
  const workspace = named?.checkout?.workspace;

  return named === undefined
    ? [root]
    : ['refs/heads/' + named.name, ...(workspace ? [workspace.root] : [])];
};

export const isPushing = (target: BranchTarget): boolean =>
  keysOf(target).some((key) => pushing.has(key));

/** Runs `push` as the only push of the branch in this process, or `busy()` while another runs. */
export async function whilePushing<T>(
  target: BranchTarget,
  push: () => Promise<T>,
  busy: () => Error,
): Promise<T> {
  if (isPushing(target)) {
    throw busy();
  }

  const keys = keysOf(target);
  for (const key of keys) {
    pushing.add(key);
  }

  try {
    return await push();
  } finally {
    for (const key of keys) {
      pushing.delete(key);
    }
  }
}
