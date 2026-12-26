import { describe, expect, it, vi } from 'vitest';

import { sha256Hex } from '../../../../hash';
import type { SpecFlowEngine } from '../../../../application';
import { parseTaskManifest, serializeTaskManifest } from '../../../../tasks/resource/codec';
import type { TaskManifest } from '../../../../tasks/resource/model';
import { contentStateOf } from '../../content-state';
import { assertTaskScopeWritable } from '../../write/task-scope';
import { TEST_SLUG, TEST_SPEC_ID, buildSnapshot, observed } from '../test-support';
import { decodePlan, encodePlan } from './codec';
import { planDocumentChange } from './index';
import { normalizeDocumentOperationInput, type AcceptInitialRequest } from './request';
import type { PlanningSnapshot } from './snapshot';

const GENERATED = '# Local store\n';

/** A Task whose task.md is the generated first text (its baseline) unless `text` says otherwise. */
function taskSnapshot(text = GENERATED): PlanningSnapshot {
  const manifest: TaskManifest = {
    id: 'local-store',
    title: 'Local store',
    type: 'implementation',
    status: 'draft',
    dependsOn: [],
    origin: { kind: 'produced', step: 'breakdown', attempt: 1 },
    documents: [
      { id: 'task', path: 'task.md', type: 'task', baselineRevision: sha256Hex(GENERATED) },
    ],
  };

  return {
    container: { kind: 'task', taskId: 'local-store' },
    manifest: {
      specId: TEST_SPEC_ID,
      slug: TEST_SLUG,
      location: 'active',
      documents: manifest.documents,
      folders: [],
    },
    manifestText: serializeTaskManifest(manifest),
    files: [observed('task.md', text)],
  };
}

const accept = (snapshot: PlanningSnapshot, documentId = 'task'): AcceptInitialRequest => ({
  action: 'accept-initial',
  documentId,
  expectedRevision: snapshot.files.find((file) => file.path === `${documentId}.md`)!.revision,
});

describe('accepting the initial content of a document', () => {
  it('drops the baseline of a Task document in the registry only, its bytes unchanged', () => {
    const snapshot = taskSnapshot();
    expect(contentStateOf(snapshot.manifest.documents[0]!, snapshot.files[0]!.revision)).toBe(
      'baseline',
    );

    const { plan, payloads } = planDocumentChange(snapshot, accept(snapshot));

    // Only task.yaml is written; task.md is the change's document, with the bytes it has.
    expect(plan.action).toBe('accept-initial');
    expect(plan.paths.map((path) => [path.path, path.role])).toEqual([
      [`specs/active/${TEST_SLUG}/tasks/local-store/task.yaml`, 'manifest'],
    ]);
    expect(plan.documents).toEqual([
      expect.objectContaining({ id: 'task', path: 'task.md', sha256: snapshot.files[0]!.sha256 }),
    ]);
    expect(plan.registry?.documents).toEqual([{ id: 'task', path: 'task.md', type: 'task' }]);
    expect(decodePlan(encodePlan(plan).text)).toEqual(plan);
    const written = parseTaskManifest(String(payloads[0]!.content), 'local-store');
    expect(written.documents).toEqual([{ id: 'task', path: 'task.md', type: 'task' }]);
    expect(contentStateOf(written.documents[0]!, snapshot.files[0]!.revision)).toBe('authored');
  });

  it('accepts a Specification document the same way', () => {
    const snapshot = buildSnapshot({
      documents: [
        { id: 'notes', path: 'notes.md', type: 'note', baselineRevision: sha256Hex('# Notes\n') },
      ],
      files: [
        { path: 'overview.md', content: '# Overview\n' },
        { path: 'notes.md', content: '# Notes\n' },
      ],
    });
    const { plan } = planDocumentChange(snapshot, accept(snapshot, 'notes'));
    expect(plan.paths.map((path) => path.role)).toEqual(['manifest']);
    expect(plan.registry?.documents.find((entry) => entry.id === 'notes')).toEqual({
      id: 'notes',
      path: 'notes.md',
      type: 'note',
    });
  });

  it('changes nothing for a document past its initial content, and succeeds', () => {
    const snapshot = taskSnapshot('# Local store\n\n## Scope\n\nThe store only.\n');
    const { plan } = planDocumentChange(snapshot, accept(snapshot));
    expect(plan.paths).toEqual([]);
    expect(plan.registry).toBeUndefined();
    expect(plan.documents.map((document) => document.id)).toEqual(['task']);
  });

  it('refuses content that changed since it was read, and an unknown document', () => {
    const snapshot = taskSnapshot();
    expect(() =>
      planDocumentChange(snapshot, { ...accept(snapshot), expectedRevision: 'stale' }),
    ).toThrow(/changed since it was read/u);
    expect(() =>
      planDocumentChange(snapshot, { ...accept(snapshot), documentId: 'missing' }),
    ).toThrow(/registered document/u);
  });

  it('is the wire action accept-initial on a document, and nothing else', () => {
    const base = { operationId: 'a', kind: 'document', documentId: 'task', expectedRevision: 'r' };
    expect(normalizeDocumentOperationInput({ ...base, action: 'accept-initial' } as never)).toEqual(
      { action: 'accept-initial', documentId: 'task', expectedRevision: 'r' },
    );
    expect(() =>
      normalizeDocumentOperationInput({ ...base, action: 'accept-initial', name: 'x' } as never),
    ).toThrow(/document and its revision only/u);
    expect(() =>
      normalizeDocumentOperationInput({
        operationId: 'a',
        action: 'accept-initial',
        kind: 'folder',
        path: 'docs',
        expectedRevision: 'r',
      } as never),
    ).toThrow(/document and its revision only/u);
  });

  it("is judged by a Task attempt's scope rule like a save of task.md (#360)", async () => {
    const snapshot = taskSnapshot();
    const { plan } = planDocumentChange(snapshot, accept(snapshot));
    const engine = (kind: 'read-only' | 'allowed') =>
      ({
        agentTaskScopeWrite: vi.fn(() => Promise.resolve({ kind })),
      }) as unknown as SpecFlowEngine;
    const target = { kind: 'task', specId: TEST_SPEC_ID, taskId: 'local-store' } as const;
    const owned = { operationId: 'turn-1' };

    await expect(
      assertTaskScopeWritable(engine('read-only'), target, plan, owned),
    ).rejects.toMatchObject({ details: { cause: 'task-scope-read-only' } });
    await expect(assertTaskScopeWritable(engine('allowed'), target, plan, owned)).resolves.toBe(
      undefined,
    );
    // The no-op of an accepted document is judged too: a read-only task.md refuses it as well.
    const accepted = taskSnapshot('# Written\n');
    await expect(
      assertTaskScopeWritable(
        engine('read-only'),
        target,
        planDocumentChange(accepted, accept(accepted)).plan,
        owned,
      ),
    ).rejects.toMatchObject({ details: { cause: 'task-scope-read-only' } });
  });
});
