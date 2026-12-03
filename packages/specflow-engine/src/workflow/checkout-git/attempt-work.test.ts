import { describe, expect, it } from 'vitest';

import type { LedgerEntry } from '../../specs/durable/ledger/model';
import type { TaskManifest } from '../../tasks/resource/model';
import type { AgentAttemptJournal } from '../agent/journal/model';
import { attemptWorkPaths, attemptWorkState } from './attempt-work';

const SPEC = 'specs/active/sso';
const TURN = 'turn-1';

const journal = (input: {
  readonly subject?: AgentAttemptJournal['subject'];
  readonly changed?: readonly string[];
  readonly declared?: readonly string[];
}) =>
  ({
    operationId: 'attempt-1',
    subject: input.subject ?? { kind: 'specification', specId: 'x' },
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

const specification = { directory: SPEC, documents: [`${SPEC}/overview.md`] };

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
      specification,
      manifests: [],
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
      specification,
      manifests: [],
    });

    expect(paths).toEqual(['src/a.ts']);
  });

  it("counts a Task attempt's own registered documents as its work", () => {
    const login = {
      id: 'login',
      documents: [{ id: 'task', path: 'task.md', type: 'task' }],
    } as unknown as TaskManifest;
    const paths = attemptWorkPaths({
      journal: journal({
        subject: { kind: 'task', specId: 'x', taskId: 'login' },
        changed: [`${SPEC}/tasks/login/task.md`, `${SPEC}/.execution/tasks/login.yaml`],
      }),
      ledger: [],
      dirty: new Set([`${SPEC}/tasks/login/task.md`, `${SPEC}/.execution/tasks/login.yaml`]),
      specification,
      manifests: [login],
    });

    expect(paths).toEqual([`${SPEC}/tasks/login/task.md`]);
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
