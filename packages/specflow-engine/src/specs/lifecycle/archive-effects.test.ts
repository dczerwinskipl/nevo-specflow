import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planArchiveMove } from './archive-effects';

vi.mock('./limits', async (original) => ({
  ...(await original<typeof import('./limits')>()),
  ARCHIVE_FILES_MAX: 3,
}));

const DIRECTORY = 'specs/active/a';
const plan = { specId: 'spec-1', slug: 'a' };
let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'archive-plan-')));
  await mkdir(join(root, DIRECTORY, '.execution/notes'), { recursive: true });
  await writeFile(join(root, DIRECTORY, 'specification.yaml'), 'spec_id: spec-1\nid: a\n');
});

afterEach(() => rm(root, { recursive: true, force: true }));

const add = async (folder: string, names: readonly string[]) => {
  for (const name of names) {
    await writeFile(join(root, DIRECTORY, folder, name), 'x\n');
  }
};

describe('planArchiveMove, the file limit', () => {
  it('does not count agent notes and run history entries', async () => {
    await add('.execution/notes', ['1.yaml', '2.yaml', '3.yaml', '4.yaml', '5.yaml']);
    await mkdir(join(root, DIRECTORY, '.execution/history/tasks/api'), { recursive: true });
    await add('.execution/history/tasks/api', ['000001.yaml', '000002.yaml', '000003.yaml']);

    expect((await planArchiveMove(root, plan)).move.files).toHaveLength(9);
  });

  it('counts every other file', async () => {
    await add('.', ['1.md', '2.md', '3.md']);

    await expect(planArchiveMove(root, plan)).rejects.toMatchObject({
      repository: [{ kind: 'specification-folder', reason: 'too-many-files' }],
    });
  });
});
