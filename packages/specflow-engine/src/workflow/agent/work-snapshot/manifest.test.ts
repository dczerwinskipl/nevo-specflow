import { describe, expect, it } from 'vitest';

import { parseSnapshotMessage, snapshotMessage, type WorkSnapshotManifest } from './manifest';
import { parseWorkRef, workRefName } from './refs';

const manifest: WorkSnapshotManifest = {
  version: 1,
  disposition: 'discard',
  specId: 'spec-1',
  subject: { kind: 'task', taskId: 'a' },
  step: 'implement',
  stepTitle: 'Implement',
  attempt: 2,
  attemptId: '0b8f2d4e-3c1a-4e5b-9f6d-7a8b9c0d1e2f',
  ended: 'interrupted',
  at: '2026-12-15T10:00:00.000Z',
  paths: [
    { path: 'src/app.ts', sha256: 'a'.repeat(64), mode: '100644' },
    { path: 'src/old.ts', sha256: null },
  ],
};

describe('work snapshot manifest', () => {
  it('reads back what the snapshot commit says, with its trailers', () => {
    const message = snapshotMessage(manifest, 'b'.repeat(40));
    expect(message.split('\n')[0]).toBe('nevo: discarded work of a (implement#2)');
    expect(message).toContain('Nevo-Action: work-discard');
    expect(message).toContain(`Nevo-Base: ${'b'.repeat(40)}`);
    expect(parseSnapshotMessage(message)).toEqual(manifest);

    const setAside = { ...manifest, disposition: 'set-aside' as const };
    const kept = snapshotMessage(setAside, 'b'.repeat(40));
    expect(kept.split('\n')[0]).toBe('nevo: set aside work of a (implement#2)');
    expect(kept).toContain('Nevo-Action: work-set-aside');
    expect(parseSnapshotMessage(kept)).toEqual(setAside);
  });

  it('reads nothing from a message that is not a snapshot', () => {
    expect(parseSnapshotMessage('fix: something\n\nbody\n')).toBeUndefined();
    expect(parseSnapshotMessage('x\n\n{"version":2}\n')).toBeUndefined();
  });
});

describe('work refs', () => {
  it('names and parses the refs of a Task and of a Specification', () => {
    const task = workRefName('discarded', {
      specId: 'spec-1',
      subject: { kind: 'task', specId: 'spec-1', taskId: 'a' },
      attemptId: manifest.attemptId,
    });
    expect(task).toBe(`refs/nevo/discarded/spec-1/task/a/${manifest.attemptId}`);
    expect(parseWorkRef(task)).toMatchObject({ state: 'discarded', attemptId: manifest.attemptId });
    const spec = workRefName('restore-requested', {
      specId: 'spec-1',
      subject: { kind: 'specification', specId: 'spec-1' },
      attemptId: manifest.attemptId,
    });
    expect(parseWorkRef(spec)).toMatchObject({
      state: 'restore-requested',
      subject: { kind: 'specification', specId: 'spec-1' },
    });
    expect(
      parseWorkRef(
        workRefName('set-aside', {
          specId: 'spec-1',
          subject: { kind: 'task', specId: 'spec-1', taskId: 'a' },
          attemptId: manifest.attemptId,
        }),
      ),
    ).toMatchObject({
      state: 'set-aside',
      ref: `refs/nevo/set-aside/spec-1/task/a/${manifest.attemptId}`,
    });
    expect(parseWorkRef('refs/nevo/other/spec-1/specification/x')).toBeUndefined();
  });

  it('refuses an id that cannot name a ref', () => {
    expect(() =>
      workRefName('discarded', {
        specId: 'bad..id',
        subject: { kind: 'specification', specId: 'bad..id' },
        attemptId: manifest.attemptId,
      }),
    ).toThrow(expect.objectContaining({ code: 'WORKFLOW_INPUT_INVALID' }));
  });
});
