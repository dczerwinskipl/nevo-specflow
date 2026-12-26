import { beforeEach, expect, it, vi } from 'vitest';

import { executeGit } from '../../git/process';
import { readCloseMergeState } from './merge-state';
import type { CloseJournal, CloseStage } from './model';

vi.mock('../../git/process');

const answer = (exitCode: number) =>
  vi.mocked(executeGit).mockResolvedValue({ exitCode, stdout: '', stderr: '' });

function journal(stage: CloseStage, recorded: object = {}, plan: object = {}): CloseJournal {
  return {
    stage,
    plan: {
      kind: 'specification-close',
      integrateToTargetBranch: true,
      source: { head: 'source' },
      target: { root: '/home', branch: 'main' },
      ...plan,
    },
    ...recorded,
  } as unknown as CloseJournal;
}

const archived = journal('archived-linked-awaiting-integration', {
  archive: { committedHead: 'archived' },
});

beforeEach(() => {
  vi.resetAllMocks();
});

it('asks the target branch for the commit, whatever the journal recorded of the merge', async () => {
  answer(0);
  expect(await readCloseMergeState(archived)).toBe('done');
  expect(executeGit).toHaveBeenLastCalledWith('/home', [
    'merge-base',
    '--is-ancestor',
    'archived',
    'refs/heads/main',
  ]);

  // The target was moved back after the merge was proven.
  answer(1);
  const integration = { sourceCommit: 'archived', publishedCommit: 'published' };
  expect(await readCloseMergeState(journal('integration-verified', { integration }))).toBe(
    'pending',
  );
  expect(vi.mocked(executeGit).mock.lastCall?.[1]).toContain('published');
});

it('does not tell when Git does not', async () => {
  answer(128);
  expect(await readCloseMergeState(archived)).toBeUndefined();
  vi.mocked(executeGit).mockRejectedValue(new Error('timeout'));
  expect(await readCloseMergeState(archived)).toBeUndefined();
});

it('needs no Git for a finished merge, one without a commit, and a Close that merges nothing', async () => {
  const states = [
    journal('disposal-initiated'),
    journal('reserved'),
    journal('archive-committed', {}, { integrateToTargetBranch: false }),
  ];

  expect(await Promise.all(states.map(readCloseMergeState))).toEqual([
    'done',
    'pending',
    undefined,
  ]);
  expect(executeGit).not.toHaveBeenCalled();
});
