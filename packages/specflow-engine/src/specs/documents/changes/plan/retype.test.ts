import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../../../hash';
import { serializeTaskManifest } from '../../../../tasks/resource/codec';
import type { TaskManifest } from '../../../../tasks/resource/model';
import { initialDocumentAuthoring } from '../../../document-authoring';
import { parseSpecificationManifestText } from '../../../model';
import { fingerprintDocumentChange } from '../fingerprint';
import { buildSnapshot, observed, TEST_SLUG, TEST_SPEC_ID } from '../test-support';
import { decodePlan, encodePlan } from './codec';
import { planDocumentChange } from './index';
import { normalizeDocumentOperationInput, type RetypeRequest } from './request';
import type { PlanningOptions, PlanningSnapshot } from './snapshot';

const VALID_TYPES = new Set(['behaviour', 'architecture', 'verification', 'notes']);

function specSnapshot(
  overrides: {
    type?: string;
    baselineRevision?: string;
    authoring?: ReturnType<typeof initialDocumentAuthoring>;
  } = {},
) {
  return buildSnapshot({
    documents: [
      {
        id: 'notes',
        path: 'notes.md',
        type: overrides.type ?? 'notes',
        ...(overrides.baselineRevision !== undefined
          ? { baselineRevision: overrides.baselineRevision }
          : {}),
        ...(overrides.authoring !== undefined ? { authoring: overrides.authoring } : {}),
      },
    ],
    files: [
      { path: 'notes.md', content: '# Notes\n' },
      { path: 'unclassified.md', content: '# Unclassified\n' },
    ],
  });
}

function retypeRequest(
  snapshot: PlanningSnapshot,
  overrides: Partial<RetypeRequest> = {},
): RetypeRequest {
  return {
    action: 'retype',
    documentId: 'notes',
    type: 'behaviour',
    expectedRegistryRevision: sha256Hex(snapshot.manifestText),
    catalogueRevision: 'cat-v1',
    ...overrides,
  };
}

function options(overrides: Partial<PlanningOptions> = {}): PlanningOptions {
  return {
    currentCatalogueRevision: 'cat-v1',
    validDocumentTypes: VALID_TYPES,
    ...overrides,
  };
}

describe('planRetype', () => {
  it('rewrites only the registry type while preserving id, path, bytes, baselineRevision, and authoring', () => {
    const authoring = { ...initialDocumentAuthoring('seed'), state: 'ready' as const };
    const baselineRevision = 'b'.repeat(64);
    const snapshot = specSnapshot({ baselineRevision, authoring });

    const result = planDocumentChange(snapshot, retypeRequest(snapshot), options());
    expect(result.plan.action).toBe('retype');
    expect(result.plan.paths.map((p) => p.role)).toEqual(['manifest']);
    const notesFile = snapshot.files.find((f) => f.path === 'notes.md')!;
    expect(result.plan.documents).toEqual([
      {
        id: 'notes',
        path: 'notes.md',
        type: 'behaviour',
        sha256: notesFile.sha256,
        bytes: notesFile.bytes,
      },
    ]);

    const updated = result.plan.registry!.documents.find((entry) => entry.id === 'notes')!;
    expect(updated).toEqual({
      id: 'notes',
      path: 'notes.md',
      type: 'behaviour',
      baselineRevision,
      authoring,
    });

    const roundTripped = decodePlan(encodePlan(result.plan).text);
    expect(roundTripped.registry?.documents.find((entry) => entry.id === 'notes')).toEqual(updated);

    const parsed = parseSpecificationManifestText(
      String(result.payloads[0]!.content),
      snapshot.manifest.slug,
      'active',
    );
    expect(parsed.documents.find((entry) => entry.id === 'notes')).toEqual(updated);
  });

  it('supports additional Task documents and protects the Task main document', () => {
    const taskManifest: TaskManifest = {
      id: 'task-1',
      title: 'Task 1',
      type: 'implementation',
      status: 'draft',
      dependsOn: [],
      origin: { kind: 'manual', actorId: 'local:me' },
      documents: [
        { id: 'task', path: 'task.md', type: 'task' },
        { id: 'notes', path: 'notes.md', type: 'notes' },
      ],
      context: [],
    };
    const taskSnapshot: PlanningSnapshot = {
      container: { kind: 'task', taskId: 'task-1' },
      manifest: {
        specId: TEST_SPEC_ID,
        slug: TEST_SLUG,
        location: 'active',
        documents: taskManifest.documents,
        folders: [],
      },
      manifestText: serializeTaskManifest(taskManifest),
      files: [observed('task.md', '# Task\n'), observed('notes.md', '# Notes\n')],
    };

    const ok = planDocumentChange(
      taskSnapshot,
      retypeRequest(taskSnapshot, { documentId: 'notes', type: 'verification' }),
      options(),
    );
    expect(ok.plan.registry?.documents[1]?.type).toBe('verification');

    expect(() =>
      planDocumentChange(
        taskSnapshot,
        retypeRequest(taskSnapshot, { documentId: 'task', type: 'verification' }),
        options(),
      ),
    ).toThrow(/protected/i);
  });

  it('protects overview and forbids assigning system types overview/task', () => {
    const snapshot = specSnapshot();
    expect(() =>
      planDocumentChange(
        snapshot,
        retypeRequest(snapshot, { documentId: 'overview', type: 'behaviour' }),
        options(),
      ),
    ).toThrow(/protected/i);

    for (const systemType of ['overview', 'task']) {
      expect(() =>
        planDocumentChange(
          snapshot,
          retypeRequest(snapshot, { documentId: 'notes', type: systemType }),
          options({ validDocumentTypes: new Set([...VALID_TYPES, systemType]) }),
        ),
      ).toThrow(/system document types/i);
    }
  });

  it('is a no-op for the same type even if that type is retired from the active catalogue', () => {
    const snapshot = specSnapshot({ type: 'retired-legacy' });

    const result = planDocumentChange(
      snapshot,
      retypeRequest(snapshot, { documentId: 'notes', type: 'retired-legacy' }),
      options(),
    );
    expect(result.plan.registry).toBeUndefined();
    expect(result.plan.paths).toEqual([]);
    expect(result.payloads).toEqual([]);
  });

  it('rejects retired replacement types, stale registry revisions, stale catalogues, and unclassified files', () => {
    const snapshot = specSnapshot();

    expect(() =>
      planDocumentChange(snapshot, retypeRequest(snapshot, { type: 'retired-legacy' }), options()),
    ).toThrow(/active catalogue/i);

    expect(() =>
      planDocumentChange(
        snapshot,
        retypeRequest(snapshot, { expectedRegistryRevision: '0'.repeat(64) }),
        options(),
      ),
    ).toThrow(/registry changed/i);

    expect(() =>
      planDocumentChange(
        snapshot,
        retypeRequest(snapshot, { catalogueRevision: 'cat-old' }),
        options(),
      ),
    ).toThrow(/catalogue changed/i);

    expect(() =>
      planDocumentChange(
        snapshot,
        retypeRequest(snapshot, { documentId: 'u-unclassified' }),
        options(),
      ),
    ).toThrow(/registered document is required/i);
  });

  it('normalizes wire input and fingerprints without catalogueRevision', () => {
    const regRev = 'a'.repeat(64);
    const normalized = normalizeDocumentOperationInput({
      operationId: '00000000-0000-4000-8000-000000000001',
      action: 'retype',
      kind: 'document',
      documentId: 'notes',
      type: 'behaviour',
      expectedRegistryRevision: regRev,
      catalogueRevision: 'cat-v1',
    });

    expect(normalized).toEqual({
      action: 'retype',
      documentId: 'notes',
      type: 'behaviour',
      expectedRegistryRevision: regRev,
      catalogueRevision: 'cat-v1',
    });

    if (normalized.action !== 'retype') {
      throw new Error(`Expected retype request, got ${normalized.action}`);
    }

    expect(fingerprintDocumentChange(normalized)).toBe(
      fingerprintDocumentChange({ ...normalized, catalogueRevision: 'cat-v2' }),
    );
  });
});
