import { mkdtemp, realpath, rm, writeFile, stat, utimes, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeVerifiedFs } from '../../document-rules/verified-file';
import { sha256Hex } from '../../../hash';
import { assertAuthoringObservation, observeAuthoringDocument } from './authoring-observation';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture(bytes = Buffer.from('original')) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'authoring-observation-')));
  roots.push(root);
  await writeFile(join(root, 'notes.md'), bytes);

  return {
    root,
    path: join(root, 'notes.md'),
    document: { id: 'notes', path: 'notes.md', bytes: bytes.length, sha256: sha256Hex(bytes) },
  };
}

describe('authoring reservation evidence', () => {
  it('checks a large file under the lock without opening or reading its contents again', async () => {
    const f = await fixture(Buffer.alloc(4 * 1024 * 1024, 97));
    const observation = await observeAuthoringDocument(nodeVerifiedFs, f.root, f.document);
    const open = vi.fn(() => {
      throw new Error('content open under lock');
    });
    await assertAuthoringObservation({ ...nodeVerifiedFs, open }, f.root, observation);
    expect(open).not.toHaveBeenCalled();
  });
  it('rejects a same-size rewrite even when mtime is restored', async () => {
    const f = await fixture();
    const observation = await observeAuthoringDocument(nodeVerifiedFs, f.root, f.document);
    const before = await stat(f.path);
    const original = await nodeVerifiedFs.lstat(f.path);
    await writeFile(f.path, 'replaced');
    await utimes(f.path, before.atime, before.mtime);
    await expect(
      assertAuthoringObservation(
        {
          ...nodeVerifiedFs,
          lstat: async (path) => {
            const current = await nodeVerifiedFs.lstat(path);
            // Force an exactly restored nanosecond mtime: ctime must independently detect the rewrite.
            if (path === f.path) {
              current.mtimeNs = original.mtimeNs;
            }

            return current;
          },
        },
        f.root,
        observation,
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });
  });
  it('rejects replacement, removal and a changed content hash before reserving', async () => {
    const f = await fixture();
    const observation = await observeAuthoringDocument(nodeVerifiedFs, f.root, f.document);
    await writeFile(join(f.root, 'replacement'), 'original');
    await rename(join(f.root, 'replacement'), f.path);
    await expect(
      assertAuthoringObservation(nodeVerifiedFs, f.root, observation),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });
    await expect(
      observeAuthoringDocument(nodeVerifiedFs, f.root, { ...f.document, sha256: '0'.repeat(64) }),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });
    await rm(f.path);
    await expect(
      assertAuthoringObservation(nodeVerifiedFs, f.root, observation),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });
  });
  it('refuses growth from the planned size before reading', async () => {
    const f = await fixture();
    await writeFile(f.path, 'a larger document');
    await expect(
      observeAuthoringDocument(nodeVerifiedFs, f.root, f.document),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });
  });
});
