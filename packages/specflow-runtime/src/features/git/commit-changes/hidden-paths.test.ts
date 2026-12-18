import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadNevoIgnorePatterns } from '../../workspaces';
import { hiddenCommitPaths } from './hidden-paths';

// The real loader, with a seam to make one read fail.
vi.mock('../../workspaces', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../workspaces')>();

  return { ...actual, loadNevoIgnorePatterns: vi.fn(actual.loadNevoIgnorePatterns) };
});

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function checkout(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'specflow-hidden-paths-'));
  roots.push(root);

  return root;
}

const SECRETS = [
  '.env',
  '.env.local',
  'config/secrets.json',
  'id_rsa',
  'a.pem',
  'deploy/server.key',
  '.nevo/local/x',
];

describe('hiddenCommitPaths', () => {
  it('hides the built-in sensitive files without a .nevoignore, and nothing else', async () => {
    const isHidden = await hiddenCommitPaths(await checkout());

    expect(SECRETS.filter(isHidden)).toEqual(SECRETS);
    expect(
      ['src/a.ts', 'keep.txt', '.nevo/local/scratch/x', 'private/notes.md'].some(isHidden),
    ).toBe(false);
  });

  it("adds the paths of the checkout root's .nevoignore", async () => {
    const root = await checkout();
    await writeFile(join(root, '.nevoignore'), 'private/\n# a comment\n!.env\n');
    const isHidden = await hiddenCommitPaths(root);

    expect(isHidden('private/notes.md')).toBe(true);
    expect(SECRETS.filter(isHidden)).toEqual(SECRETS);
    expect(isHidden('src/a.ts')).toBe(false);
  });

  it('keeps the built-in rules when the .nevoignore is not a file', async () => {
    const root = await checkout();
    await mkdir(join(root, '.nevoignore'));
    const isHidden = await hiddenCommitPaths(root);

    expect(SECRETS.filter(isHidden)).toEqual(SECRETS);
  });

  it('fails closed when the .nevoignore exists but its read fails', async () => {
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    vi.mocked(loadNevoIgnorePatterns).mockRejectedValueOnce(denied);

    await expect(hiddenCommitPaths(await checkout())).rejects.toBe(denied);
  });
});
