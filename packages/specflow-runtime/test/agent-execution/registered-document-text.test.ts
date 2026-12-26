import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  bootstrapProjectHome,
  serializeSpecificationManifest,
} from '@nevo/specflow-engine/testing';
import { afterEach, expect, it } from 'vitest';

import { registeredDocumentText } from '../../src/features/agent-execution/broker/documents';

let root = '';
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
});

it('reads the text of a registered document of a Specification or a Task by its path', async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'document-text-')));
  const specId = randomUUID();
  const dir = join(root, 'specs/active/hand');
  await mkdir(join(dir, 'mock-photos'), { recursive: true });
  await mkdir(join(dir, 'tasks/api'), { recursive: true });
  await mkdir(join(root, '.nevo'));
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(root, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: true\n');
  await writeFile(
    join(dir, 'specification.yaml'),
    serializeSpecificationManifest({
      specId,
      slug: 'hand',
      title: 'Hand',
      archetype: {
        id: 'minimal',
        version: 1,
        requirements: [{ documentType: 'overview', minCount: 1 }],
      },
      documents: [
        { id: 'overview', path: 'overview.md', type: 'overview' },
        { id: 'sources', path: 'mock-photos/SOURCES.md', type: 'mock' },
        { id: 'gone', path: 'gone.md', type: 'mock' },
      ],
      folders: [],
      location: 'active',
      priority: 10,
      created: '2026-12-26',
    }),
  );
  await writeFile(join(dir, 'overview.md'), '# Hand\n');
  await writeFile(join(dir, 'mock-photos/SOURCES.md'), 'of the page\n');
  await writeFile(join(dir, 'loose.md'), 'nobody registered it\n');
  await writeFile(
    join(dir, 'tasks/api/task.yaml'),
    [
      'schemaVersion: 1',
      'id: api',
      'title: API',
      'type: implementation',
      'status: draft',
      'dependsOn: []',
      'origin: { kind: manual, actorId: local:me }',
      'documents:',
      '  - { id: task, path: task.md, type: task }',
      '  - { id: sources, path: mock-photos-SOURCES.md, type: mock }',
      '',
    ].join('\n'),
  );
  await writeFile(join(dir, 'tasks/index.yaml'), 'schemaVersion: 1\ntasks:\n  - id: api\n');
  await writeFile(join(dir, 'tasks/api/task.md'), '# API\n');
  await writeFile(join(dir, 'tasks/api/mock-photos-SOURCES.md'), 'of the Task\n');
  const engine = await bootstrapProjectHome(root);

  const text = (path: string, taskId?: string) =>
    registeredDocumentText(engine, specId, taskId, path);
  expect(await text('mock-photos/SOURCES.md')).toBe('of the page\n');
  expect(await text('mock-photos-SOURCES.md', 'api')).toBe('of the Task\n');
  for (const path of ['gone.md', 'loose.md', 'none.md']) {
    expect(await text(path)).toBeUndefined();
  }
}, 20_000);
