import { GitCapabilityError } from '../../src/git/errors';
import {
  executeGitMutation,
  MUTATION_NOT_TERMINATED,
  type GitMutationOptions,
} from '../../src/git/mutation';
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

/** Whether a mutating Git call changes the user's index (a temporary one is named in its environment). */
export const changesIndex = (args: readonly string[], options?: GitMutationOptions): boolean =>
  args.includes('update-index') && options?.env?.GIT_INDEX_FILE === undefined;

export const movesBranch = (args: readonly string[]): boolean => args.includes('update-ref');

/**
 * A Git process that does not end when it is killed: the `nth` call `matches` accepts is reported so,
 * and does its work only at `finish()`, after the answer of the operation.
 */
export function stuckGit(
  matches: (args: readonly string[], options?: GitMutationOptions) => boolean,
  nth = 1,
): { readonly mutate: typeof executeGitMutation; readonly finish: () => Promise<void> } {
  let seen = 0;
  let late: (() => Promise<unknown>) | undefined;

  return {
    mutate: (cwd, args, options) => {
      if (matches(args, options) && ++seen === nth) {
        late = () => executeGitMutation(cwd, args, options);

        return Promise.reject(
          new GitCapabilityError(
            'GIT_OPERATION_UNCERTAIN',
            'Git did not end.',
            MUTATION_NOT_TERMINATED,
          ),
        );
      }

      return executeGitMutation(cwd, args, options);
    },
    finish: async () => {
      if (late === undefined) {
        throw new Error('No Git call was stuck.');
      }

      await late();
    },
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
