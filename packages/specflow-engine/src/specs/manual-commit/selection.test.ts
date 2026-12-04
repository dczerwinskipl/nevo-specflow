import { describe, expect, it } from 'vitest';

import { ledgerRevisionOf } from '../durable/ledger/revision';
import {
  closureOf,
  editedSince,
  fingerprintOfRequest,
  operationsRevisionOf,
  revisionOfScope,
  selectEntries,
  type ScopeEntry,
  type WorkingContent,
} from './selection';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

/** The closure's paths; a refusal fails the test. */
function pathsOf(...args: Parameters<typeof closureOf>): string[] {
  const closure = closureOf(...args);
  if (!closure.ok) {
    throw new Error(`closure unprovable: ${closure.truncated.join(', ')}`);
  }

  return closure.paths;
}

function entry(path: string, operationIds: string[], post: string | null = A): ScopeEntry {
  return {
    owner: 'definitions',
    path,
    postSha256: post,
    operationIds,
    operationCount: operationIds.length,
    recordedAt: '2026-10-27T10:00:00.000Z',
    reason: 'auto-commit-off',
  };
}

describe('closureOf', () => {
  const entries = [
    entry('a.md', ['op-1']),
    entry('b.md', ['op-1', 'op-2']),
    entry('c.md', ['op-2']),
    entry('d.md', ['op-3']),
    entry('e.md', []),
  ];

  it('adds every path that shares an operation with a selected one, transitively', () => {
    expect(pathsOf(entries, ['a.md'])).toEqual(['a.md', 'b.md', 'c.md']);
    expect(pathsOf(entries, ['c.md'])).toEqual(['a.md', 'b.md', 'c.md']);
  });

  it('leaves independent paths alone', () => {
    expect(pathsOf(entries, ['d.md'])).toEqual(['d.md']);
    expect(pathsOf(entries, ['e.md'])).toEqual(['e.md']);
    expect(pathsOf(entries, ['d.md', 'e.md'])).toEqual(['d.md', 'e.md']);
  });

  it('is sorted and does not depend on the order of the seed', () => {
    expect(pathsOf(entries, ['c.md', 'a.md'])).toEqual(pathsOf(entries, ['a.md']));
  });
});

describe('closureOf with an unlinked registry', () => {
  // The Task index: every Task operation rewrites it, so it would tie them all together.
  const entries = [
    entry('tasks/index.yaml', ['create-a', 'create-b'], A),
    entry('tasks/a/task.yaml', ['create-a']),
    entry('tasks/a/task.md', ['create-a']),
    entry('tasks/b/task.yaml', ['create-b']),
  ];
  const unlinked = new Set(['tasks/index.yaml']);

  it('joins no operations through it, and takes it only when asked for', () => {
    expect(pathsOf(entries, ['tasks/a/task.md'])).toEqual([
      'tasks/a/task.md',
      'tasks/a/task.yaml',
      'tasks/b/task.yaml',
      'tasks/index.yaml',
    ]);
    expect(pathsOf(entries, ['tasks/a/task.md'], unlinked)).toEqual([
      'tasks/a/task.md',
      'tasks/a/task.yaml',
    ]);
    expect(pathsOf(entries, ['tasks/b/task.yaml', 'tasks/index.yaml'], unlinked)).toEqual([
      'tasks/b/task.yaml',
      'tasks/index.yaml',
    ]);
    expect(
      selectEntries(entries, ['tasks/b/task.yaml', 'tasks/index.yaml'], unlinked),
    ).toMatchObject({ ok: true });
  });

  it('does not count its forgotten operation ids', () => {
    const truncated = [{ ...entries[0]!, operationCount: 80 }, ...entries.slice(1)];
    expect(pathsOf(truncated, ['tasks/b/task.yaml'], unlinked)).toEqual(['tasks/b/task.yaml']);
  });

  it('keeps the request key of a request without one', () => {
    const base = { scope: 's', specId: 'x', message: 'm', paths: ['a'], ledgerRevision: undefined };
    expect(fingerprintOfRequest({ ...base, unlinkedPaths: [] })).toBe(fingerprintOfRequest(base));
    expect(fingerprintOfRequest({ ...base, unlinkedPaths: ['a'] })).not.toBe(
      fingerprintOfRequest(base),
    );
  });
});

describe('closureOf with forgotten operation ids', () => {
  const truncated = { ...entry('a.md', ['op-51']), operationCount: 51 };
  const entries = [truncated, entry('b.md', ['op-51']), entry('c.md', ['op-9'])];

  it('refuses with the truncated paths instead of widening to the scope', () => {
    expect(closureOf(entries, ['c.md'])).toEqual({
      ok: false,
      kind: 'unprovable',
      truncated: ['a.md'],
    });
    expect(selectEntries(entries, ['c.md'])).toEqual({
      ok: false,
      kind: 'closure-unprovable',
      paths: ['a.md'],
    });
    expect(selectEntries(entries, ['a.md', 'b.md'])).toMatchObject({
      ok: false,
      kind: 'closure-unprovable',
    });
  });

  it('selects every entry of the scope together, which splits nothing', () => {
    expect(selectEntries(entries, ['c.md', 'a.md', 'b.md'])).toEqual({
      ok: true,
      selected: entries,
    });
    expect(selectEntries(entries, undefined)).toEqual({ ok: true, selected: entries });
  });
});

describe('selectEntries', () => {
  const entries = [
    entry('a.md', ['op-1']),
    entry('b.md', ['op-1']),
    entry('c.md', ['op-2']),
    entry('d.md', ['op-2', 'op-3']),
    entry('e.md', ['op-3']),
  ];

  it('selects every entry without a subset', () => {
    expect(selectEntries(entries, undefined)).toEqual({ ok: true, selected: entries });
  });

  it('selects a subset that is closed under shared operations, in ledger order', () => {
    const check = selectEntries(entries, ['b.md', 'a.md']);
    expect(check).toEqual({ ok: true, selected: [entries[0], entries[1]] });
  });

  it('accepts duplicates in the request', () => {
    expect(selectEntries(entries, ['a.md', 'a.md', 'b.md'])).toMatchObject({ ok: true });
  });

  it('names the closure a subset needs, through a chain of operations', () => {
    expect(selectEntries(entries, ['c.md'])).toEqual({
      ok: false,
      kind: 'not-closed',
      paths: ['c.md', 'd.md', 'e.md'],
    });
    expect(selectEntries(entries, ['a.md'])).toEqual({
      ok: false,
      kind: 'not-closed',
      paths: ['a.md', 'b.md'],
    });
  });

  it('names the paths that are not in the ledger first', () => {
    expect(selectEntries(entries, ['a.md', 'zzz.md', 'b.md', 'aaa.md'])).toEqual({
      ok: false,
      kind: 'unknown-path',
      paths: ['aaa.md', 'zzz.md'],
    });
  });

  it('never selects a path outside the entries, whatever the subset names', () => {
    for (const subset of [['.nevo/config.yaml'], ['../x'], ['a.md', 'x/../a.md']]) {
      const check = selectEntries(entries, subset);
      expect(check.ok).toBe(false);
    }
  });
});

describe('editedSince', () => {
  const entries = [entry('a.md', [], A), entry('b.md', [], B), entry('gone.md', [], null)];
  const working = (values: Record<string, WorkingContent>): Map<string, WorkingContent> =>
    new Map(Object.entries(values));

  it('is empty when every path holds its post-image, a removed one being absent', () => {
    expect(editedSince(entries, working({ 'a.md': A, 'b.md': B, 'gone.md': null }))).toEqual([]);
  });

  it('lists a changed, a returned and an unreadable path, sorted', () => {
    expect(editedSince(entries, working({ 'a.md': C, 'b.md': B, 'gone.md': A }))).toEqual([
      'a.md',
      'gone.md',
    ]);
    expect(
      editedSince(entries, working({ 'a.md': undefined, 'b.md': null, 'gone.md': null })),
    ).toEqual(['a.md', 'b.md']);
  });

  it('counts a path that was not read as edited', () => {
    expect(editedSince(entries, working({ 'a.md': A, 'gone.md': null }))).toEqual(['b.md']);
  });
});

describe('the revision of a scope', () => {
  it('is the ledger revision: stable, order independent and sensitive to every entry', () => {
    const one = [entry('a.md', ['x'], A), entry('b.md', ['y'], B)];
    const two = [entry('b.md', ['y'], B), entry('a.md', ['x'], A)];
    expect(revisionOfScope(one)).toBe(revisionOfScope(two));
    expect(revisionOfScope(one)).toBe(ledgerRevisionOf(one));
    expect(revisionOfScope([entry('a.md', [], A)])).not.toBe(revisionOfScope(one));
    expect(revisionOfScope([entry('a.md', [], C), entry('b.md', [], B)])).not.toBe(
      revisionOfScope(one),
    );
  });
});

describe('the fingerprint of a request', () => {
  const base = {
    scope: 'specification',
    specId: 'spec-1',
    message: 'subject\n\nbody',
    paths: ['b.md', 'a.md'],
    ledgerRevision: 'rev',
  };

  it('ignores the order and the duplicates of the paths', () => {
    expect(fingerprintOfRequest(base)).toBe(
      fingerprintOfRequest({ ...base, paths: ['a.md', 'b.md', 'a.md'] }),
    );
  });

  it('changes with every part of the request', () => {
    const reference = fingerprintOfRequest(base);
    for (const changed of [
      { ...base, scope: 'all' },
      { ...base, specId: 'spec-2' },
      { ...base, specId: undefined },
      { ...base, message: 'other' },
      { ...base, paths: ['a.md'] },
      { ...base, paths: undefined },
      { ...base, ledgerRevision: undefined },
      { ...base, ledgerRevision: 'other' },
    ]) {
      expect(fingerprintOfRequest(changed)).not.toBe(reference);
    }
  });

  it('tells no paths from an empty list of paths', () => {
    expect(fingerprintOfRequest({ ...base, paths: undefined })).not.toBe(
      fingerprintOfRequest({ ...base, paths: [] }),
    );
  });
});

describe('operationsRevisionOf', () => {
  it('changes when an operation lands on a path after planning, even with the same content', () => {
    const run = { ...entry('specs/active/s/.execution/specification.yaml', ['op-a']), owner: 'x' };
    const planned = operationsRevisionOf([run]);
    // Another operation rewrites the shared run record with the same bytes: the content revision
    // stays, the operations revision does not, so the stale plan is refused.
    const landed = { ...run, operationIds: ['op-a', 'op-b'], operationCount: 2 };

    expect(revisionOfScope([landed])).toBe(revisionOfScope([run]));
    expect(operationsRevisionOf([landed])).not.toBe(planned);
    expect(operationsRevisionOf([{ ...run }])).toBe(planned);
  });
});
