import type * as GitAdapter from '../../src/version-control/commits/git-adapter';

/**
 * The seams of every commit port the Engine opens in a test file that mocks the port's module with
 * {@link withCommitSeams}. A test sets one to do something at an exact point of a commit, whichever
 * operation makes it, and clears it afterwards.
 */
export const commitSeams: {
  -readonly [Name in keyof GitAdapter.CommitPortSeams]: GitAdapter.CommitPortSeams[Name];
} = {};

export function clearCommitSeams(): void {
  for (const name of Object.keys(commitSeams)) {
    delete commitSeams[name as keyof typeof commitSeams];
  }
}

/** Runs `action` at the next commit that reaches `seam`, once. */
export function onceAt(
  seam: Exclude<keyof GitAdapter.CommitPortSeams, 'read' | 'mutate'>,
  action: () => Promise<void>,
): void {
  commitSeams[seam] = async () => {
    delete commitSeams[seam];
    await action();
  };
}

/** The factory for `vi.mock('<path>/version-control/commits/git-adapter', withCommitSeams)`. */
export async function withCommitSeams(
  original: () => Promise<unknown>,
): Promise<typeof GitAdapter> {
  const actual = (await original()) as typeof GitAdapter;

  return {
    ...actual,
    createGitCommitPort: (engine, own) => actual.createGitCommitPort(engine, own ?? commitSeams),
  };
}
