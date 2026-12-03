import { describe, expect, it } from 'vitest';

import type { LedgerEntry } from '../../specs/durable/ledger/model';
import type { AgentAttemptJournal } from '../agent/journal/model';
import { attemptWorkPaths, attemptWorkState } from './attempt-work';

const SPEC = 'specs/active/sso';
const TURN = 'turn-1';

const journal = (input: {
  readonly changed?: readonly string[];
  readonly declared?: readonly string[];
}) =>
  ({
    operationId: 'attempt-1',
    subject: { kind: 'specification', specId: 'x' },
    turns: [{ invocationId: TURN }],
    ...(input.changed
      ? { dirtySet: { paths: input.changed.map((path) => ({ path, sha256: 'a' })) } }
      : {}),
    ...(input.declared ? { proposal: { changes: { paths: input.declared } } } : {}),
  }) as unknown as AgentAttemptJournal;

/** A ledger entry made by `executions` (an owner's own write has none of the attempt's). */
const entry = (path: string, executions: readonly string[], unattributed = false) =>
  ({
    path,
    authors: { executions: [...executions], ...(unattributed ? { unattributed: true } : {}) },
  }) as unknown as LedgerEntry;

describe('attemptWorkPaths', () => {
  it('is what the attempt wrote, left and declared, as far as it is uncommitted now', () => {
    const paths = attemptWorkPaths({
      journal: journal({
        changed: ['src/a.ts', 'src/committed-since.ts'],
        declared: ['src/declared.ts'],
      }),
      ledger: [
        entry(`${SPEC}/overview.md`, [TURN]),
        entry(`${SPEC}/design.md`, [TURN], true),
        entry(`${SPEC}/owner.md`, ['owner-turn']),
      ],
      dirty: new Set([
        `${SPEC}/overview.md`,
        `${SPEC}/design.md`,
        `${SPEC}/owner.md`,
        'src/a.ts',
        'src/declared.ts',
        'src/unrelated.ts',
      ]),
      directory: SPEC,
    });

    // A path recorded when the Turn ended but committed since is not uncommitted work any more.
    expect(paths).toEqual([
      `${SPEC}/design.md`,
      `${SPEC}/overview.md`,
      'src/a.ts',
      'src/declared.ts',
    ]);
  });

  it("never counts SpecFlow's own records as the attempt's work", () => {
    const records = [
      `${SPEC}/specification.yaml`,
      `${SPEC}/.execution/specification.yaml`,
      `${SPEC}/tasks/index.yaml`,
    ];
    const paths = attemptWorkPaths({
      journal: journal({ changed: [...records, 'src/a.ts'] }),
      ledger: records.map((path) => entry(path, [TURN])),
      dirty: new Set([...records, 'src/a.ts']),
      directory: SPEC,
    });

    expect(paths).toEqual(['src/a.ts']);
  });

  it('counts the documents of the Tasks a planning attempt created as its work, not their manifests', () => {
    const created = [
      `${SPEC}/tasks/index.yaml`,
      `${SPEC}/tasks/login/task.yaml`,
      `${SPEC}/tasks/login/task.md`,
      `${SPEC}/tasks/login/screens.md`,
      `${SPEC}/tasks/logout/task.yaml`,
      `${SPEC}/tasks/logout/task.md`,
    ];
    const paths = attemptWorkPaths({
      journal: journal({ changed: created }),
      ledger: created.map((path) => entry(path, [TURN])),
      dirty: new Set(created),
      directory: SPEC,
    });

    expect(paths).toEqual([
      `${SPEC}/tasks/login/screens.md`,
      `${SPEC}/tasks/login/task.md`,
      `${SPEC}/tasks/logout/task.md`,
    ]);
  });
});

describe('attemptWorkState', () => {
  const turns = (...finalized: readonly boolean[]) =>
    finalized.map((done, index) => ({
      invocationId: `turn-${String(index + 1)}`,
      ...(done ? { finalizedAt: '2026-12-03T10:00:00.000Z' } : {}),
    })) as unknown as AgentAttemptJournal['turns'];

  it('lists an open attempt once one of its Turns settled, its last one never started too', () => {
    expect(attemptWorkState(undefined, { turns: turns(true) })).toBe('open');
    // Turn 1 ended, the owner pressed Continue, Turn 2 was bound but never admitted.
    expect(attemptWorkState(undefined, { turns: turns(true, false) })).toBe('open');
    expect(attemptWorkState({ kind: 'taken-over' }, { turns: turns(true, false) })).toBe(
      'taken-over',
    );
  });

  it('lists no attempt before a Turn settled, nor one that ended otherwise', () => {
    expect(attemptWorkState(undefined, { turns: turns(false) })).toBeUndefined();
    expect(attemptWorkState({ kind: 'finished' }, { turns: turns(true) })).toBeUndefined();
    expect(attemptWorkState({ kind: 'abandoned' }, { turns: turns(true) })).toBeUndefined();
  });
});
