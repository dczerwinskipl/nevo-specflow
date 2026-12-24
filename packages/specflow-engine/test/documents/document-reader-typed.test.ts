// Filesystem integration (no Git operations of its own): the typed document read of the workflow gates.
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { getProjectCatalogue } from '../../src/definitions/process-catalogue';
import { sha256Hex } from '../../src/hash';
import { applyDocumentChange } from '../../src/specs/documents/api';
import { readRegisteredDocumentsOfType } from '../../src/specs/documents/document-reader';
import {
  GIT_OFF,
  documentsProject,
  handBuiltSpecification,
  removeTrackedRoots,
} from '../support/documents-fixture';

afterEach(removeTrackedRoots);

describe('readRegisteredDocumentsOfType', () => {
  it('lists the documents of one type in registry order, with text, content state, missing and unreadable files', async () => {
    const fixture = await documentsProject(GIT_OFF);
    const spec = await handBuiltSpecification(fixture, {
      documents: [
        { id: 'overview', path: 'overview.md', type: 'overview' },
        // Written since: its file differs from the recorded initial content.
        { id: 'second', path: 'b.md', type: 'research', baselineRevision: sha256Hex('# B\n') },
        { id: 'note', path: 'note.md', type: 'note' },
        // Still the initial content the Engine wrote: its content state is `baseline`.
        { id: 'first', path: 'a.md', type: 'research', baselineRevision: sha256Hex('# A\n') },
        { id: 'gone', path: 'gone.md', type: 'research' },
        { id: 'folder', path: 'folder.md', type: 'research' },
      ],
      files: {
        'overview.md': '# Overview\n',
        'b.md': '## Findings\n',
        'note.md': '# Note\n',
        'a.md': '# A\n',
      },
    });
    // Registered, but not a regular file: it exists and cannot be read.
    await mkdir(join(spec.dir, 'folder.md'));

    await expect(
      readRegisteredDocumentsOfType(
        fixture.engine,
        { kind: 'specification', specId: spec.specId },
        'research',
      ),
    ).resolves.toEqual([
      { id: 'second', present: true, text: '## Findings\n' },
      { id: 'first', present: true, text: '# A\n', baseline: true },
      { id: 'gone', present: false },
      { id: 'folder', present: true, unreadable: true },
    ]);
  }, 240000);

  it('finds a document added with a type the project does not define (a run keeps its gates, ADR 0041)', async () => {
    const fixture = await documentsProject(GIT_OFF);
    const spec = await handBuiltSpecification(fixture, {
      documents: [{ id: 'overview', path: 'overview.md', type: 'overview' }],
      files: { 'overview.md': '# Overview\n' },
    });
    const { catalogue } = await getProjectCatalogue(fixture.engine);
    expect(catalogue.documentTypes.map((type) => type.id)).not.toContain('retired');

    await applyDocumentChange(fixture.engine, spec.specId, randomUUID(), {
      action: 'create',
      documents: [{ path: 'retired.md', content: '# Retired\n', type: 'retired' }],
      folders: [],
    });

    await expect(
      readRegisteredDocumentsOfType(
        fixture.engine,
        { kind: 'specification', specId: spec.specId },
        'retired',
      ),
    ).resolves.toMatchObject([{ id: 'retired', present: true, text: '# Retired\n' }]);
  }, 240000);
});
