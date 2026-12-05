import { holdsProjectControlLock } from '../../src/project/control-lock';
import { nodeDocumentFileOps } from '../../src/specs/documents/write/file-effects';
import { flushDocumentCommits } from '../../src/specs/documents/queue/flush';
import { git } from '../support/git-project';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writableProject, text } from '../support/document-writes';
import { removeTrackedRoots } from '../support/documents-fixture';
import { useSlowGitTestTimeouts } from '../support/platform';
import { applyDocumentChange } from '../../src/specs/documents/api';
import { readSpecificationDocumentTree } from '../../src/specs/documents/tree-reader';
import { readSpecificationDocument } from '../../src/specs/documents/document-reader';

useSlowGitTestTimeouts();
afterEach(removeTrackedRoots);

describe('durable authoring declarations', () => {
  it('changes only the registry, replays the same operation, survives fresh reads and later Save/external writes', async () => {
    const project = await writableProject();
    const before = await readSpecificationDocumentTree(project.engine, project.specId);
    const document = before.documents.find((entry) => entry.id === 'notes-1')!;
    const content = await text(project, 'notes-1.md');
    const operationId = randomUUID();
    const request = {
      action: 'authoring',
      documentId: document.id,
      state: 'ready',
      expectedRevision: document.revision,
      expectedAuthoringRevision: document.authoring!.revision,
    } as const;
    const result = await applyDocumentChange(project.engine, project.specId, operationId, request);
    expect(result.documents[0]?.id).toBe(document.id);
    expect(await text(project, 'notes-1.md')).toBe(content);
    const declared = await readSpecificationDocumentTree(project.engine, project.specId);
    expect(declared.revision).not.toBe(before.revision);
    expect(declared.documents.find((entry) => entry.id === document.id)?.authoring?.state).toBe(
      'ready',
    );
    const manifest = await readFile(join(project.dir, 'specification.yaml'), 'utf8');
    await applyDocumentChange(project.engine, project.specId, operationId, request);
    expect(await readFile(join(project.dir, 'specification.yaml'), 'utf8')).toBe(manifest);
    await applyDocumentChange(project.engine, project.specId, randomUUID(), {
      action: 'save',
      documentId: document.id,
      content: '# Changed',
      expectedRevision: document.revision,
    });
    await writeFile(join(project.dir, 'notes-1.md'), '# External edit');
    const reloaded = await readSpecificationDocument(project.engine, project.specId, document.id);
    expect(reloaded.authoring?.state).toBe('ready');
    expect(reloaded.content).toBe('# External edit');
    expect(reloaded.authoring?.revision).not.toBe(document.authoring!.revision);
    await expect(
      applyDocumentChange(project.engine, project.specId, randomUUID(), request),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });
    expect(await text(project, 'notes-1.md')).toBe('# External edit');
  });

  it('commits only registry metadata and a repeated current declaration creates no empty commit', async () => {
    const project = await writableProject({ git: true });
    const checkout = { workspaceId: project.workspaceId, root: project.root };
    const before = git(project.root, 'rev-parse', 'HEAD');
    const tree = await readSpecificationDocumentTree(project.engine, project.specId);
    const document = tree.documents.find((entry) => entry.id === 'notes-1')!;
    await applyDocumentChange(project.engine, project.specId, randomUUID(), {
      action: 'authoring',
      documentId: document.id,
      state: 'ready',
      expectedRevision: document.revision,
      expectedAuthoringRevision: document.authoring!.revision,
    });
    await flushDocumentCommits(project.engine, checkout);
    expect(git(project.root, 'rev-list', '--count', `${before}..HEAD`)).toBe('1');
    expect(git(project.root, 'show', '--name-only', '--format=', 'HEAD')).toBe(
      'specs/active/hand/specification.yaml',
    );
    const head = git(project.root, 'rev-parse', 'HEAD');
    const current = (
      await readSpecificationDocumentTree(project.engine, project.specId)
    ).documents.find((entry) => entry.id === document.id)!;
    const result = await applyDocumentChange(project.engine, project.specId, randomUUID(), {
      action: 'authoring',
      documentId: document.id,
      state: 'ready',
      expectedRevision: current.revision,
      expectedAuthoringRevision: current.authoring!.revision,
    });
    await flushDocumentCommits(project.engine, checkout);
    expect(result.commit.state).toBe('not-applicable');
    expect(git(project.root, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(project.root, 'status', '--porcelain')).toBe('');
  });

  it('does not open large target content under the control lock during an authoring write', async () => {
    const project = await writableProject();
    await writeFile(join(project.dir, 'notes-1.md'), Buffer.alloc(4 * 1024 * 1024, 97));
    const document = (
      await readSpecificationDocumentTree(project.engine, project.specId)
    ).documents.find((entry) => entry.id === 'notes-1')!;
    await applyDocumentChange(
      project.engine,
      project.specId,
      randomUUID(),
      {
        action: 'authoring',
        documentId: document.id,
        state: 'ready',
        expectedRevision: document.revision,
        expectedAuthoringRevision: document.authoring!.revision,
      },
      {
        files: {
          ...nodeDocumentFileOps,
          verified: {
            ...nodeDocumentFileOps.verified,
            open: async (path, flags) => {
              if (path.endsWith('notes-1.md')) {
                expect(holdsProjectControlLock(project.engine.context)).toBe(false);
              }

              return nodeDocumentFileOps.verified.open(path, flags);
            },
          },
        },
      },
    );
    expect(
      (await readSpecificationDocumentTree(project.engine, project.specId)).documents.find(
        (entry) => entry.id === document.id,
      )?.authoring?.state,
    ).toBe('ready');
  });

  it('rechecks saved content during reservation and refuses without publishing metadata if it changes', async () => {
    const project = await writableProject();
    const tree = await readSpecificationDocumentTree(project.engine, project.specId);
    const document = tree.documents.find((entry) => entry.id === 'notes-1')!;
    const before = await text(project, 'specification.yaml');
    const originalContent = await text(project, 'notes-1.md');
    const originalStat = await stat(join(project.dir, 'notes-1.md'));
    await expect(
      applyDocumentChange(
        project.engine,
        project.specId,
        randomUUID(),
        {
          action: 'authoring',
          documentId: document.id,
          state: 'ready',
          expectedRevision: document.revision,
          expectedAuthoringRevision: document.authoring!.revision,
        },
        {
          hooks: {
            afterAdmission: async () => {
              await writeFile(
                join(project.dir, 'notes-1.md'),
                'x'.repeat(Buffer.byteLength(originalContent)),
              );
              await utimes(join(project.dir, 'notes-1.md'), originalStat.atime, originalStat.mtime);
            },
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });
    expect(await text(project, 'specification.yaml')).toBe(before);
  });
});
