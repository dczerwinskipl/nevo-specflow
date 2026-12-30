import { QueryClient } from '@tanstack/react-query';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';
import { commitChangesKeys } from '../changes/queries';
import { followCheckout } from './followCheckout';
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
