import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installProjectDefinitionFiles } from '../../src/definitions/install-project';
import { getProjectCatalogue } from '../../src/definitions/process-catalogue';
import { nodeVerifiedFs, type VerifiedFs } from '../../src/specs/document-rules/verified-file';
import { applyDocumentChange } from '../../src/specs/documents/api';
import { readSpecificationDocument } from '../../src/specs/documents/document-reader';
import { readSpecificationDocumentTree } from '../../src/specs/documents/tree-reader';
import { admitDocumentChange } from '../../src/specs/documents/write/admission';
import { nodeDocumentFileOps } from '../../src/specs/documents/write/file-effects';
import { serializeTaskIndex, serializeTaskManifest } from '../../src/tasks/resource/codec';
import type { TaskManifest } from '../../src/tasks/resource/model';
import { engineAgentContextSource } from '../../src/workflow/agent/context/engine-source';
import { gatherAgentContext } from '../../src/workflow/agent/context/gather';
import { text, writableProject } from '../support/document-writes';
import { removeTrackedRoots } from '../support/documents-fixture';
import { useSlowGitTestTimeouts } from '../support/platform';

useSlowGitTestTimeouts();
afterEach(removeTrackedRoots);

async function setupProject() {
  const project = await writableProject();
  await installProjectDefinitionFiles(project.root);

  return project;
}

describe('durable document retype (real I/O)', () => {
  it('rewrites only the registry type, preserves bytes/authoring/id/path, replays idempotently, and supports same-type no-op', async () => {
    const project = await setupProject();
    const catalogue = await getProjectCatalogue(project.engine);
    const replacementType =
      catalogue.catalogue.documentTypes.find(
        (entry) => entry.id !== 'overview' && entry.id !== 'notes',
      )?.id ?? 'behaviour';

    // Declare Ready first to verify authoring state is preserved across retype.
    const initialTree = await readSpecificationDocumentTree(project.engine, project.specId);
    const target = initialTree.documents.find((entry) => entry.id === 'notes-1')!;
    await applyDocumentChange(project.engine, project.specId, randomUUID(), {
      action: 'authoring',
      documentId: target.id,
      state: 'ready',
      expectedRevision: target.revision,
      expectedAuthoringRevision: target.authoring!.revision,
    });

    const beforeTree = await readSpecificationDocumentTree(project.engine, project.specId);
    const beforeDoc = beforeTree.documents.find((entry) => entry.id === 'notes-1')!;
    const beforeBytes = await text(project, 'notes-1.md');
    const operationId = randomUUID();
    const request = {
      action: 'retype' as const,
      kind: 'document' as const,
      documentId: beforeDoc.id,
      type: replacementType,
      expectedRegistryRevision: beforeTree.registryRevision!,
      catalogueRevision: catalogue.catalogue.revision,
    };

    const result = await applyDocumentChange(project.engine, project.specId, operationId, request);
    expect(result.documents[0]).toMatchObject({
      id: beforeDoc.id,
      path: beforeDoc.path,
      type: replacementType,
    });
    expect(await text(project, 'notes-1.md')).toBe(beforeBytes);

    const afterRead = await readSpecificationDocument(project.engine, project.specId, beforeDoc.id);
    expect(afterRead.type).toBe(replacementType);
    expect(afterRead.path).toBe(beforeDoc.path);
    expect(afterRead.authoring?.state).toBe('ready');

    // Idempotent replay with same operationId does not mutate the manifest again.
    const manifestAfterFirst = await readFile(join(project.dir, 'specification.yaml'), 'utf8');
    await applyDocumentChange(project.engine, project.specId, operationId, request);
    expect(await readFile(join(project.dir, 'specification.yaml'), 'utf8')).toBe(
      manifestAfterFirst,
    );

    // Same-type request is a no-op.
    const afterTree = await readSpecificationDocumentTree(project.engine, project.specId);
    const noopResult = await applyDocumentChange(project.engine, project.specId, randomUUID(), {
      action: 'retype',
      kind: 'document',
      documentId: beforeDoc.id,
      type: replacementType,
      expectedRegistryRevision: afterTree.registryRevision!,
      catalogueRevision: catalogue.catalogue.revision,
    });
    expect(noopResult.commit.state).toBe('not-applicable');
    expect(await readFile(join(project.dir, 'specification.yaml'), 'utf8')).toBe(
      manifestAfterFirst,
    );
  });

  it('detects concurrent registry edits between admission and reservation without overwriting them', async () => {
    const project = await setupProject();
    const catalogue = await getProjectCatalogue(project.engine);
    const replacementType =
      catalogue.catalogue.documentTypes.find(
        (entry) => entry.id !== 'overview' && entry.id !== 'notes',
      )?.id ?? 'behaviour';
    const tree = await readSpecificationDocumentTree(project.engine, project.specId);
    const target = tree.documents.find((entry) => entry.id === 'notes-1')!;

    await expect(
      applyDocumentChange(
        project.engine,
        project.specId,
        randomUUID(),
        {
          action: 'retype',
          kind: 'document',
          documentId: target.id,
          type: replacementType,
          expectedRegistryRevision: tree.registryRevision!,
          catalogueRevision: catalogue.catalogue.revision,
        },
        {
          hooks: {
            afterAdmission: async () => {
              await applyDocumentChange(project.engine, project.specId, randomUUID(), {
                action: 'authoring',
                documentId: target.id,
                state: 'ready',
                expectedRevision: target.revision,
                expectedAuthoringRevision: target.authoring!.revision,
              });
            },
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_REVISION_CONFLICT' });

    const current = await readSpecificationDocument(project.engine, project.specId, target.id);
    expect(current.type).toBe(target.type);
    expect(current.authoring?.state).toBe('ready');
  });

  it('does not scan the container directory or open/hash unrelated files during admission', async () => {
    const project = await setupProject();
    await writeFile(join(project.dir, 'unrelated-large.bin'), Buffer.alloc(2 * 1024 * 1024, 65));
    await writeFile(join(project.dir, 'unrelated-notes.md'), '# Unrelated\n');

    const tree = await readSpecificationDocumentTree(project.engine, project.specId);
    const catalogue = await getProjectCatalogue(project.engine);
    const replacementType =
      catalogue.catalogue.documentTypes.find(
        (entry) => entry.id !== 'overview' && entry.id !== 'notes',
      )?.id ?? 'behaviour';

    const openedPaths: string[] = [];
    const openSpy: VerifiedFs['open'] = (path, flags) => {
      openedPaths.push(path);

      return nodeVerifiedFs.open(path, flags);
    };

    await admitDocumentChange(
      project.engine,
      { kind: 'specification', specId: project.specId },
      {
        action: 'retype',
        documentId: 'notes-1',
        type: replacementType,
        expectedRegistryRevision: tree.registryRevision!,
        catalogueRevision: catalogue.catalogue.revision,
      },
      {
        read: {
          fs: {
            ...nodeVerifiedFs,
            open: openSpy,
          },
        },
      },
    );

    expect(openedPaths.some((p) => p.includes('unrelated'))).toBe(false);
    expect(openedPaths.some((p) => p.endsWith('overview.md'))).toBe(false);
    expect(openedPaths.some((p) => p.endsWith('notes-1.md'))).toBe(true);
  });

  it('recovers an interrupted retype operation via recoverOperation', async () => {
    const project = await setupProject();
    const catalogue = await getProjectCatalogue(project.engine);
    const replacementType =
      catalogue.catalogue.documentTypes.find(
        (entry) => entry.id !== 'overview' && entry.id !== 'notes',
      )?.id ?? 'behaviour';
    const tree = await readSpecificationDocumentTree(project.engine, project.specId);
    const operationId = randomUUID();

    await expect(
      applyDocumentChange(
        project.engine,
        project.specId,
        operationId,
        {
          action: 'retype',
          kind: 'document',
          documentId: 'notes-1',
          type: replacementType,
          expectedRegistryRevision: tree.registryRevision!,
          catalogueRevision: catalogue.catalogue.revision,
        },
        {
          files: {
            ...nodeDocumentFileOps,
            writeStaged: () => Promise.reject(new Error('simulated crash during manifest staging')),
          },
        },
      ),
    ).rejects.toThrow();

    const recoveredResult = await applyDocumentChange(project.engine, project.specId, operationId, {
      action: 'retype',
      kind: 'document',
      documentId: 'notes-1',
      type: replacementType,
      expectedRegistryRevision: tree.registryRevision!,
      catalogueRevision: catalogue.catalogue.revision,
    });
    expect(recoveredResult.stage).toBe('completed');

    const recovered = await readSpecificationDocument(project.engine, project.specId, 'notes-1');
    expect(recovered.type).toBe(replacementType);
  });

  it('updates compiled agent context type and preserves explicit ID-based references after retype', async () => {
    const project = await setupProject();
    const catalogue = await getProjectCatalogue(project.engine);
    const replacementType =
      catalogue.catalogue.documentTypes.find(
        (entry) => entry.id !== 'overview' && entry.id !== 'notes',
      )?.id ?? 'behaviour';
    const tree = await readSpecificationDocumentTree(project.engine, project.specId);

    await applyDocumentChange(project.engine, project.specId, randomUUID(), {
      action: 'retype',
      kind: 'document',
      documentId: 'notes-1',
      type: replacementType,
      expectedRegistryRevision: tree.registryRevision!,
      catalogueRevision: catalogue.catalogue.revision,
    });

    const taskDir = join(project.dir, 'tasks', 'task-1');
    await mkdir(taskDir, { recursive: true });
    const taskManifest: TaskManifest = {
      id: 'task-1',
      title: 'Task 1',
      type: 'implementation',
      status: 'draft',
      dependsOn: [],
      origin: { kind: 'manual', actorId: 'local:test' },
      documents: [{ id: 'task', path: 'task.md', type: 'task' }],
      context: [{ kind: 'specification-document', id: 'notes-1', required: true }],
    };
    await writeFile(
      join(project.dir, 'tasks', 'index.yaml'),
      serializeTaskIndex({ tasks: [{ id: 'task-1' }] }),
    );
    await writeFile(join(taskDir, 'task.yaml'), serializeTaskManifest(taskManifest));
    await writeFile(join(taskDir, 'task.md'), '# Task 1\n');

    const gathered = await gatherAgentContext(
      {
        references: {
          specificationDocument: () => Promise.resolve(true),
          specificationDocuments: () => Promise.resolve(new Set(['overview', 'notes-1'])),
        } as never,
      },
      engineAgentContextSource(project.engine),
      { kind: 'specification', specId: project.specId },
      {
        specId: project.specId,
        taskId: 'task-1',
        ...taskManifest,
      },
    );

    const entry = gathered.documents.find((doc) => doc.id === 'notes-1');
    expect(entry).toBeDefined();
    expect(entry?.type).toBe(replacementType);
    // Explicit ID-based reference still resolves after retype.
    const specRef = gathered.taskContext?.entries.find(
      (item) => item.kind === 'specification-document' && item.ref === 'notes-1',
    );
    expect(specRef).toMatchObject({
      kind: 'specification-document',
      ref: 'notes-1',
      path: 'specs/active/hand/notes-1.md',
    });
    // Type-based selection reflects the new type, not the old one.
    expect(
      gathered.documents.filter((doc) => doc.type === replacementType).map((d) => d.id),
    ).toContain('notes-1');
    expect(gathered.documents.filter((doc) => doc.type === 'notes').map((d) => d.id)).not.toContain(
      'notes-1',
    );
    // Type-dependent instructions match the new type's definition in the catalogue.
    const typeDef = gathered.documentTypes.find((t) => t.id === entry?.type);
    const expectedDef = catalogue.catalogue.documentTypes.find((t) => t.id === replacementType);
    expect(typeDef?.instructions).toBe(expectedDef?.instructions);
  });
});
