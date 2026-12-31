import { QueryClient } from '@tanstack/react-query';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { RepositoryBranchWorktree } from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import { commitChangesKeys } from '../changes/queries';
import { branchUpdateKeys } from './keys';
import { followCheckout, followNamedCheckout } from './followCheckout';
import { readCheckoutAgain } from './readAgain';

const SPEC = 'nevo-6';
const checkout = (revision: string, branch = 'feature/nevo-6'): CheckoutGitState => ({
  git: 'on',
  canCommit: true,
  canViewWorktree: true,
  branch,
  revision,
  files: [],
  attempts: [],
  waits: {},
});

it('reads the workspace again when the checkout is on another branch', () => {
  const client = new QueryClient();
  const workspace = ['specifications', SPEC, 'workspace'];
  client.setQueryData(workspace, {});
  const isOld = () => client.getQueryState(workspace)?.isInvalidated;

  followCheckout(client, SPEC, checkout('r1'), checkout('r2'));
  expect(isOld()).toBe(false);
  followCheckout(client, SPEC, checkout('r2'), checkout('r3', 'main'));
  expect(isOld()).toBe(true);
});

describe('the diff of the uncommitted files', () => {
  const uncommitted = commitChangesKeys.manifest(SPEC, 'current');
  const commit = commitChangesKeys.manifest(SPEC, 'a'.repeat(40));

  function shown() {
    const client = new QueryClient();
    client.setQueryData(uncommitted, {});
    client.setQueryData(commit, {});

    return {
      client,
      isOld: () => client.getQueryState(uncommitted)?.isInvalidated,
      isCommitOld: () => client.getQueryState(commit)?.isInvalidated,
    };
  }

  it('is read again when somebody changed the files, and not otherwise', () => {
    const page = shown();
    followCheckout(page.client, SPEC, checkout('r1'), checkout('r1'));
    expect(page.isOld()).toBe(false);

    followCheckout(page.client, SPEC, checkout('r1'), checkout('r2'));
    expect(page.isOld()).toBe(true);
    expect(page.isCommitOld()).toBe(false);
  });

  it('is read again after an operation of this page', async () => {
    const page = shown();
    await readCheckoutAgain(page.client, SPEC);

    expect(page.isOld()).toBe(true);
    expect(page.isCommitOld()).toBe(false);
  });
});

describe('the folder of a branch by its name', () => {
  const REF = { branch: 'feature/repository-page' };
  const remote = branchUpdateKeys.remote(REF);
  const [ONE, TWO] = ['1'.repeat(40), '2'.repeat(40)];
  const at = (head?: string, rebasing = false): RepositoryBranchWorktree => ({
    state: 'present',
    worktree: { name: 'repo-page', kind: 'linked', managed: false, ...(rebasing && { rebasing }) },
    uncommittedFiles: 0,
    canViewWorktree: true,
    ...(head === undefined ? {} : { head }),
  });

  function shownAt(head: string) {
    const client = new QueryClient();
    const isOld = () => client.getQueryState(remote)?.isInvalidated;
    const read = () =>
      client.setQueryData(remote, { remote: { name: 'origin' }, branch: { head } });
    read();

    return { client, isOld, read };
  }

  it('is at another commit with as many files: the branch is read again', () => {
    const { client, isOld } = shownAt(ONE);
    followNamedCheckout(client, REF, at(ONE), at(ONE));
    expect(isOld()).toBe(false);

    followNamedCheckout(client, REF, at(ONE), at(TWO));
    expect(isOld()).toBe(true);
  });

  it('contradicts the first read of the page: the branch is read again, once', () => {
    const { client, isOld, read } = shownAt(ONE);
    followNamedCheckout(client, REF, undefined, at(TWO));
    expect(isOld()).toBe(true);

    read();
    followNamedCheckout(client, REF, at(TWO), at(TWO));
    expect(isOld()).toBe(false);
  });

  it('names no commit during a rebase, which contradicts nothing', () => {
    const { client, isOld } = shownAt(ONE);
    followNamedCheckout(client, REF, undefined, at(undefined, true));
    expect(isOld()).toBe(false);
  });
});
