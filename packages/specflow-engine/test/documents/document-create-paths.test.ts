import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyDocumentChange } from '../../src/specs/documents/api';
import { nodeDocumentFileOps } from '../../src/specs/documents/write/file-effects';
import { findDocumentChangeJournal } from '../../src/specs/documents/write/journal-store';
import { failure, removeTrackedRoots } from '../support/documents-fixture';
import {
  checkoutClaimFree,
  errnoError,
  noSleep,
  writableProject,
} from '../support/document-writes';
import { useSlowGitTestTimeouts } from '../support/platform';

useSlowGitTestTimeouts();
afterEach(removeTrackedRoots);
const options = { sleep: noSleep, retries: { count: 0, delayMs: 0 } } as const;
const create = (path: string) => ({
  action: 'create' as const,
  documents: [{ path, content: '# Notes\n', type: 'notes' }],
  folders: [],
});

describe('creating a document by its complete relative path', () => {
  it('creates missing ancestors in one operation, supports existing parents and never overwrites', async () => {
    const project = await writableProject();
    const request = create('research/api/notes.md');
    const operationId = randomUUID();
    const result = await applyDocumentChange(
      project.engine,
      project.specId,
      operationId,
      request,
      options,
    );
    expect(result).toMatchObject({
      stage: 'completed',
      documents: [{ path: 'research/api/notes.md', type: 'notes' }],
    });
    expect(await readFile(join(project.dir, 'research/api/notes.md'), 'utf8')).toBe('# Notes\n');
    expect(
      (await applyDocumentChange(project.engine, project.specId, operationId, request, options))
        .replayed,
    ).toBe(true);
    expect(
      (
        await applyDocumentChange(
          project.engine,
          project.specId,
          randomUUID(),
          create('research/api/next.md'),
          options,
        )
      ).stage,
    ).toBe('completed');
    expect(
      await failure(
        applyDocumentChange(project.engine, project.specId, randomUUID(), request, options),
      ),
    ).toMatchObject({ code: 'DOCUMENT_PATH_CONFLICT' });
    expect(await readFile(join(project.dir, 'research/api/notes.md'), 'utf8')).toBe('# Notes\n');
  });

  it('retains a recoverable operation when a parent cannot be created, then resumes the same operation', async () => {
    const project = await writableProject();
    const operationId = randomUUID();
    const request = create('research/api/notes.md');
    const files = {
      ...nodeDocumentFileOps,
      mkdir: async (path: string) => {
        if (path === join(project.dir, 'research/api')) {
          throw errnoError('EACCES');
        }

        await nodeDocumentFileOps.mkdir(path);
      },
    };
    expect(
      await failure(
        applyDocumentChange(project.engine, project.specId, operationId, request, {
          ...options,
          files,
        }),
      ),
    ).toMatchObject({ code: 'DOCUMENT_WRITE_FAILED' });
    expect((await stat(join(project.dir, 'research'))).isDirectory()).toBe(true);
    expect(
      await stat(join(project.dir, 'research/api/notes.md')).catch(() => undefined),
    ).toBeUndefined();
    expect(await findDocumentChangeJournal(project.engine.context, operationId)).toMatchObject({
      stage: 'recovery-required',
      recoveryPhase: 'write',
    });
    expect(await checkoutClaimFree(project)).toBe(false);
    expect(
      (await applyDocumentChange(project.engine, project.specId, operationId, request, options))
        .stage,
    ).toBe('completed');
    expect(await readFile(join(project.dir, 'research/api/notes.md'), 'utf8')).toBe('# Notes\n');
    expect(await checkoutClaimFree(project)).toBe(true);
  });

  it('refuses file-as-parent and folder-as-file collisions without creating extra ancestors', async () => {
    const project = await writableProject();
    await writeFile(join(project.dir, 'parent.md'), 'existing');
    await mkdir(join(project.dir, 'folder.md'));
    // An unregistered empty physical directory is invisible in the logical tree; publication
    // still refuses it as a foreign target, rather than replacing it with a file.
    for (const [path, code] of [
      ['parent.md/child/notes.md', 'DOCUMENT_PATH_CONFLICT'],
      ['folder.md', 'DOCUMENT_REVISION_CONFLICT'],
    ] as const) {
      expect(
        await failure(
          applyDocumentChange(project.engine, project.specId, randomUUID(), create(path), options),
        ),
      ).toMatchObject({ code });
    }

    expect(await checkoutClaimFree(project)).toBe(true);
    expect(await readFile(join(project.dir, 'parent.md'), 'utf8')).toBe('existing');
  });
});
