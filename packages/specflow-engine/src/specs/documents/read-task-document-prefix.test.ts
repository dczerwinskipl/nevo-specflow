import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { sha256Hex } from '../../hash';
import type { SpecFlowEngine } from '../../application';
import { DocumentError } from '../document-rules/errors';
import { readTaskDocumentPrefix } from './document-reader';
import { CONTENT_HASH_MAX_BYTES } from './limits';
import * as loadedSpec from './loaded-specification';

describe('readTaskDocumentPrefix', () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  function setupTaskDir(content: string) {
    // The reader refuses a redirected root; the temp directory is one on macOS and (as an 8.3 name) Windows.
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'nevo-task-prefix-')));
    dirs.push(dir);
    writeFileSync(join(dir, 'task.md'), content, 'utf8');

    vi.spyOn(loadedSpec, 'loadDocumentContainer').mockResolvedValue({
      container: { kind: 'task', taskId: 't-1' },
      specId: 'spec-1',
      slug: 'spec-1',
      location: 'active',
      workspaceId: 'ws-1',
      workspaceRoot: dir,
      specDir: dir,
      rootDir: dir,
      registryFile: 'task.yaml',
      manifest: {
        id: 't-1',
        title: 'Task 1',
        type: 'implementation',
        status: 'draft',
        dependsOn: [],
        origin: { kind: 'manual', actorId: 'owner' },
        documents: [{ id: 'task', path: 'task.md', type: 'task' }],
      },
      manifestBytes: Buffer.from(''),
    } as unknown as loadedSpec.LoadedDocumentContainer);

    return dir;
  }

  it('reads only the bounded prefix of a large task.md file', async () => {
    const body = '# Task 1\n\n' + 'a'.repeat(CONTENT_HASH_MAX_BYTES + 1024);
    setupTaskDir(body);

    const prefix = await readTaskDocumentPrefix({} as SpecFlowEngine, 'spec-1', 't-1', 'task', 32);

    expect(prefix).toBe(body.slice(0, 32));
  });

  it('verifies options.revision and rejects with DOCUMENT_REVISION_UNAVAILABLE when the file changed', async () => {
    const initial = '# Task 1\n\nInitial scope body.\n';
    const dir = setupTaskDir(initial);
    const initialRevision = sha256Hex(Buffer.from(initial, 'utf8'));

    const matched = await readTaskDocumentPrefix(
      {} as SpecFlowEngine,
      'spec-1',
      't-1',
      'task',
      64,
      { revision: initialRevision },
    );
    expect(matched).toBe(initial);

    writeFileSync(join(dir, 'task.md'), '# Task 1\n\nUpdated elsewhere.\n', 'utf8');

    await expect(
      readTaskDocumentPrefix({} as SpecFlowEngine, 'spec-1', 't-1', 'task', 64, {
        revision: initialRevision,
      }),
    ).rejects.toMatchObject<Partial<DocumentError>>({
      code: 'DOCUMENT_REVISION_UNAVAILABLE',
    });
  });
});
