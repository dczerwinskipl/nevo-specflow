import { describe, expect, it } from 'vitest';
import { authoringOf, initialDocumentAuthoring } from '../../../document-authoring';
import { buildSnapshot, TEST_OPERATION_ID } from '../test-support';
import { planDocumentChange } from './index';
import { decodePlan, encodePlan } from './codec';
import type { AuthoringRequest } from './request';
import { parseSpecificationManifestText } from '../../../model';
import type { PlanningSnapshot } from './snapshot';

const options = { operationId: TEST_OPERATION_ID };
const request = (
  snapshot: PlanningSnapshot,
  state: 'draft' | 'ready' = 'ready',
): AuthoringRequest => ({
  action: 'authoring',
  documentId: 'overview',
  state,
  expectedRevision: snapshot.files[0]!.revision,
  expectedAuthoringRevision: authoringOf(snapshot.manifest.documents[0]!.authoring).revision,
});

describe('explicit authoring declarations', () => {
  it('changes only the registry, round trips the parser and durable codec, and leaves content/identity intact', () => {
    const snapshot = buildSnapshot();
    const result = planDocumentChange(snapshot, request(snapshot), options);
    expect(result.plan.paths.map((path) => path.role)).toEqual(['manifest']);
    expect(result.plan.documents[0]?.sha256).toBe(snapshot.files[0]!.sha256);
    const record = result.plan.registry!.documents[0]!.authoring;
    expect(record?.state).toBe('ready');
    expect(decodePlan(encodePlan(result.plan).text).registry?.documents[0]?.authoring).toEqual(
      record,
    );
    const parsed = parseSpecificationManifestText(
      String(result.payloads[0]!.content),
      snapshot.manifest.slug,
      'active',
    );
    expect(parsed.documents[0]?.authoring).toEqual(record);
    expect(parsed.documents[0]?.path).toBe('overview.md');
  });

  it('rejects stale content or metadata before constructing any write', () => {
    const snapshot = buildSnapshot();
    expect(() =>
      planDocumentChange(snapshot, { ...request(snapshot), expectedRevision: 'stale' }, options),
    ).toThrow(/changed/u);
    expect(() =>
      planDocumentChange(
        snapshot,
        { ...request(snapshot), expectedAuthoringRevision: 'stale' },
        options,
      ),
    ).toThrow(/changed/u);
  });

  it('does not make Draft → Ready → Draft an ABA match', () => {
    const original = initialDocumentAuthoring('first');
    let snapshot = buildSnapshot();
    snapshot = {
      ...snapshot,
      manifest: {
        ...snapshot.manifest,
        documents: snapshot.manifest.documents.map((entry) => ({ ...entry, authoring: original })),
      },
    };
    const old = request(snapshot);
    for (const [state, operationId] of [
      ['ready', 'op-1'],
      ['draft', 'op-2'],
    ] as const) {
      const { plan } = planDocumentChange(snapshot, request(snapshot, state), { operationId });
      snapshot = {
        ...snapshot,
        manifest: { ...snapshot.manifest, documents: plan.registry!.documents },
      };
    }

    expect(snapshot.manifest.documents[0]?.authoring?.state).toBe('draft');
    expect(() => planDocumentChange(snapshot, old, options)).toThrow(/changed/u);
  });

  it('preserves Ready on Save and rename, without conflating it with baseline or workflow', () => {
    const ready = { ...initialDocumentAuthoring('record'), state: 'ready' as const };
    const snapshot = buildSnapshot({
      documents: [
        {
          id: 'notes',
          path: 'notes.md',
          type: 'behaviour',
          authoring: ready,
          baselineRevision: 'a'.repeat(64),
        },
      ],
      files: [{ path: 'notes.md', content: '# Notes' }],
    });
    const saved = planDocumentChange(snapshot, {
      action: 'save',
      documentId: 'notes',
      content: '# Changed',
      expectedRevision: snapshot.files[0]!.revision,
    });
    expect(saved.plan.registry).toBeUndefined();
    const renamed = planDocumentChange(snapshot, {
      action: 'rename',
      target: { kind: 'document', documentId: 'notes' },
      name: 'renamed.md',
      expectedRevision: snapshot.files[0]!.revision,
    });
    expect(
      renamed.plan.registry?.documents.find((entry) => entry.id === 'notes')?.authoring,
    ).toEqual(ready);
  });

  it('defaults new registered text to Draft without backfilling legacy entries', () => {
    const snapshot = buildSnapshot();
    const result = planDocumentChange(
      snapshot,
      {
        action: 'create',
        documents: [{ path: 'new.md', type: 'behaviour', content: '# New' }],
        folders: [],
      },
      options,
    );
    expect(result.plan.registry?.documents[0]?.authoring).toBeUndefined();
    expect(result.plan.registry?.documents[1]?.authoring?.state).toBe('draft');
    expect(authoringOf(undefined).state).toBeUndefined();
  });

  it('requires registered text, supports JSON despite no content editor, and refuses Tasks/archive', () => {
    const json = buildSnapshot({
      documents: [{ id: 'config', path: 'config.json', type: 'behaviour' }],
      files: [{ path: 'config.json', content: '{}' }],
    });
    expect(
      planDocumentChange(json, { ...request(json), documentId: 'config' }, options).plan.action,
    ).toBe('authoring');
    expect(() =>
      planDocumentChange(
        { ...json, files: json.files.map((file) => ({ ...file, kind: 'binary' })) },
        { ...request(json), documentId: 'config' },
        options,
      ),
    ).toThrow(/text/u);
    expect(() =>
      planDocumentChange(
        { ...json, container: { kind: 'task', taskId: 't1' } },
        request(json),
        options,
      ),
    ).toThrow(/Task/u);
    expect(() =>
      planDocumentChange(buildSnapshot({ location: 'archive' }), request(buildSnapshot()), options),
    ).toThrow(/archived/u);
  });

  it('rejects malformed stored state and authoring keys during replay', () => {
    const snapshot = buildSnapshot();
    const result = planDocumentChange(snapshot, request(snapshot), options);
    const value = JSON.parse(encodePlan(result.plan).text) as {
      registry: { documents: { authoring: Record<string, unknown> }[] };
    };
    value.registry.documents[0]!.authoring.approved = true;
    expect(() => decodePlan(JSON.stringify(value))).toThrow();
    const invalid = String(result.payloads[0]!.content).replace('state: ready', 'state: approved');
    expect(() =>
      parseSpecificationManifestText(invalid, snapshot.manifest.slug, 'active'),
    ).toThrow();
  });
});
