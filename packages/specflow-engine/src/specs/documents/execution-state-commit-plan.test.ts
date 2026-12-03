import { describe, expect, it } from 'vitest';

import type { LedgerEntry } from '../durable/ledger/model';
import {
  foreignSharedOf,
  planOwnerCommit,
  startCommitPathsOf,
  withShared,
  type HeldExecutionState,
} from './execution-state-commit-plan';

const DIR = 'specs/active/s';
const INDEX = `${DIR}/tasks/index.yaml`;
const SPEC_RUN = `${DIR}/.execution/specification.yaml`;
const runOf = (task: string) => `${DIR}/.execution/tasks/${task}.yaml`;
const manifestOf = (task: string) => `${DIR}/tasks/${task}/task.yaml`;
const draftOf = (task: string) => `${DIR}/tasks/${task}/task.md`;
const DOCUMENT = `${DIR}/design.md`;

function entry(
  path: string,
  operationIds: string[],
  extra: Partial<Pick<LedgerEntry, 'operationCount' | 'executions'>> = {},
): LedgerEntry {
  return {
    path,
    postSha256: 'a'.repeat(64),
    operationIds,
    operationCount: extra.operationCount ?? operationIds.length,
    recordedAt: '2026-12-03T00:00:00.000Z',
    reason: 'auto-commit-off',
    ...(extra.executions ? { executions: extra.executions } : {}),
  };
}

const plan = (entries: LedgerEntry[], operationIds: string[], pending = new Set<string>()) =>
  planOwnerCommit({ entries, directory: DIR, operationIds, pending });

/** What the commit takes: the plan's closure without what `withShared` holds (no Task moved). */
async function committed(
  entries: LedgerEntry[],
  operationIds: string[],
  moved: string[] = [],
  initial?: HeldExecutionState,
) {
  const { closure, shared } = plan(entries, operationIds);
  const held = await withShared(
    initial,
    {
      ledger: entries,
      entries,
      closure,
      index: INDEX,
      directory: DIR,
      unlinked: shared,
    },
    (paths) =>
      Promise.resolve(
        paths.map((path) => ({
          path,
          working: 'w',
          head: moved.some((task) => path === manifestOf(task)) ? null : 'h',
        })),
      ),
  );

  return { paths: closure.filter((path) => !(held?.paths.includes(path) ?? false)), held };
}

describe('planOwnerCommit', () => {
  it("keeps another Task's take-over out of a Return", () => {
    const entries = [
      entry(runOf('a'), ['start-a', 'return-a']),
      entry(runOf('b'), ['take-over-b']),
      entry(draftOf('b'), ['edit-b']),
    ];

    expect(plan(entries, ['return-a']).closure).toEqual([runOf('a')]);
  });

  it('takes the earlier history of the same path, with what those operations wrote', () => {
    const entries = [
      entry(runOf('a'), ['start-a', 'return-a']),
      entry(manifestOf('a'), ['start-a']),
      entry(runOf('b'), ['take-over-b']),
    ];

    expect(plan(entries, ['return-a']).closure).toEqual([runOf('a'), manifestOf('a')].sort());
  });

  it('never splits an operation that also wrote a document outside the execution state', () => {
    const entries = [entry(runOf('a'), ['finish-a']), entry(DOCUMENT, ['finish-a', 'edit'])];

    expect(plan(entries, ['finish-a']).closure).toEqual([DOCUMENT, runOf('a')].sort());
  });

  it('takes nothing without operation ids', () => {
    expect(plan([entry(runOf('a'), ['start-a']), entry(INDEX, ['create-a'])], []).closure).toEqual(
      [],
    );
  });

  it('refuses when an entry forgot older operation ids, even an unrelated one', () => {
    const entries = [
      entry(runOf('a'), ['return-a']),
      entry(draftOf('b'), ['edit-b-51'], { operationCount: 51 }),
    ];

    expect(() => plan(entries, ['return-a'])).toThrow(
      expect.objectContaining({
        code: 'MANUAL_COMMIT_SUBSET_INVALID',
        details: { cause: 'closure-unprovable', paths: [draftOf('b')] },
      }),
    );
  });
});

describe('the shared files', () => {
  it('take the index when this operation wrote it and nothing else is in it', async () => {
    const entries = [
      entry(INDEX, ['create-a']),
      entry(manifestOf('a'), ['create-a']),
      entry(runOf('b'), ['take-over-b']),
    ];

    expect(await committed(entries, ['create-a'], ['a'])).toEqual({
      paths: [manifestOf('a'), INDEX].sort(),
      held: undefined,
    });
  });

  it("hold the index with another Task's registration, and the Task this commit creates with it", async () => {
    const entries = [
      entry(INDEX, ['create-a', 'create-b']),
      entry(SPEC_RUN, ['create-a']),
      entry(manifestOf('a'), ['create-a']),
      entry(runOf('a'), ['create-a']),
      entry(manifestOf('b'), ['create-b']),
    ];

    const { paths, held } = await committed(entries, ['create-a'], ['a', 'b']);

    // The run record holds this commit's own operation, whose Task waits with the index: it waits
    // too, so HEAD never shows the run past a step whose Tasks it lacks. Nothing is committed.
    expect(paths).toEqual([]);
    expect(held).toMatchObject({ shared: [SPEC_RUN, INDEX].sort() });
    expect(held?.paths).toEqual([INDEX, SPEC_RUN, manifestOf('a'), runOf('a')].sort());
  });

  it('hold the run record when an edited file of the commit’s own operation is held', async () => {
    const entries = [entry(SPEC_RUN, ['finish']), entry(DOCUMENT, ['finish'])];

    const { paths, held } = await committed(entries, ['finish'], [], {
      edited: [DOCUMENT],
      paths: [DOCUMENT],
    });

    expect(paths).toEqual([]);
    expect(held).toMatchObject({ edited: [DOCUMENT], paths: [DOCUMENT, SPEC_RUN].sort() });
  });

  it('hold the index but commit an edit of a Task HEAD already registers', async () => {
    const entries = [
      entry(INDEX, ['edit-a', 'create-b']),
      entry(manifestOf('a'), ['edit-a']),
      entry(manifestOf('b'), ['create-b']),
    ];

    expect(await committed(entries, ['edit-a'], ['b'])).toEqual({
      paths: [manifestOf('a')],
      held: expect.objectContaining({ shared: [INDEX], paths: [INDEX] }) as HeldExecutionState,
    });
  });

  it("hold the Specification run record while it carries another Task's operation", async () => {
    const entries = [
      entry(SPEC_RUN, ['finish-a', 'finish-b']),
      entry(runOf('a'), ['finish-a']),
      entry(runOf('b'), ['finish-b']),
    ];

    const { paths, held } = await committed(entries, ['finish-a']);

    expect(paths).toEqual([runOf('a')]);
    expect(held).toMatchObject({ shared: [SPEC_RUN], paths: [SPEC_RUN] });
  });

  it('are not taken when no operation of the commit wrote them', () => {
    const entries = [entry(SPEC_RUN, ['finish-b']), entry(runOf('a'), ['return-a'])];

    expect(plan(entries, ['return-a']).closure).toEqual([runOf('a')]);
  });

  it('hold one that forgot older operations', () => {
    const entries = [
      entry(SPEC_RUN, ['finish-a'], { operationCount: 60 }),
      entry(runOf('a'), ['finish-a']),
    ];

    expect(foreignSharedOf(entries, new Set([SPEC_RUN]), new Set([SPEC_RUN, runOf('a')]))).toEqual([
      SPEC_RUN,
    ]);
  });
});

describe('startCommitPathsOf', () => {
  const start = (
    entries: LedgerEntry[],
    subject: { taskId?: string },
    pending = new Set<string>(),
  ) => startCommitPathsOf({ entries, directory: DIR, pending, subject });

  it("takes the owner's operations on the subject's run record, not another Task's or a draft", () => {
    const entries = [
      entry(runOf('a'), ['start-a']),
      entry(draftOf('a'), ['edit-a']),
      entry(runOf('b'), ['take-over-b']),
    ];

    expect(start(entries, { taskId: 'a' })).toEqual({
      operationIds: ['start-a'],
      paths: [runOf('a')],
    });
  });

  it("never takes what an open attempt's agent wrote", () => {
    const agent = { executions: [{ operationId: 'turn', executionId: 'exec-1' }] };
    const entries = [entry(runOf('a'), ['turn'], agent)];

    expect(start(entries, { taskId: 'a' }, new Set(['exec-1']))).toEqual({
      operationIds: [],
      paths: [],
    });

    const mixed = [entry(runOf('a'), ['owner', 'turn'], agent)];
    expect(start(mixed, { taskId: 'a' }, new Set(['exec-1']))).toEqual({
      operationIds: [],
      paths: [],
    });
  });

  it('takes nothing it cannot prove apart', () => {
    const entries = [
      entry(runOf('a'), ['start-a']),
      entry(draftOf('b'), ['edit-b-51'], { operationCount: 51 }),
    ];

    expect(start(entries, { taskId: 'a' }).paths).toEqual([]);
  });

  it("takes nothing that reaches another subject's records", () => {
    const entries = [entry(SPEC_RUN, ['start-spec', 'finish-b']), entry(runOf('b'), ['finish-b'])];

    expect(start(entries, {})).toEqual({ operationIds: [], paths: [] });
    expect(start([entry(SPEC_RUN, ['start-spec'])], {})).toEqual({
      operationIds: ['start-spec'],
      paths: [SPEC_RUN],
    });
  });
});
