import { describe, expect, it } from 'vitest';

import type { LedgerEntry } from '../durable/ledger/model';
import {
  foreignSharedOf,
  leftDecisionOperationsOf,
  orphanNoteOperationsOf,
  planOwnerCommit,
  startCommitPathsOf,
  withShared,
  type HeldExecutionState,
} from './execution-state-commit-plan';
import { foldRunRecords } from './execution-state-run-records';

const DIR = 'specs/active/s';
const INDEX = `${DIR}/tasks/index.yaml`;
const SPEC_RUN = `${DIR}/.execution/specification.yaml`;
const runOf = (task: string) => `${DIR}/.execution/tasks/${task}.yaml`;
const manifestOf = (task: string) => `${DIR}/tasks/${task}/task.yaml`;
const draftOf = (task: string) => `${DIR}/tasks/${task}/task.md`;
const DOCUMENT = `${DIR}/design.md`;
const noteOf = (id: string) => `${DIR}/.execution/notes/${id}.yaml`;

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

interface Subject {
  readonly taskId?: string;
}

const plan = (entries: LedgerEntry[], operationIds: string[], subject: Subject = {}) =>
  planOwnerCommit({ entries, directory: DIR, operationIds, subject, pending: new Set<string>() });

/**
 * What the commit takes: the plan's closure without what `withShared` holds (no Task moved), the
 * whole closure held when an earlier operation cannot be separated (as `commitExecutionState`).
 */
async function committed(
  entries: LedgerEntry[],
  operationIds: string[],
  {
    moved = [],
    initial,
    subject = {},
  }: {
    moved?: string[];
    initial?: HeldExecutionState;
    subject?: Subject;
  } = {},
) {
  const { closure, shared, admitted, inseparable } = plan(entries, operationIds, subject);
  const start: HeldExecutionState | undefined =
    inseparable.length > 0 ? { edited: [], paths: closure, inseparable } : initial;
  const held = await withShared(
    start,
    {
      ledger: entries,
      admitted,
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

    expect(plan(entries, ['return-a'], { taskId: 'a' })).toMatchObject({
      closure: [runOf('a')],
      inseparable: [],
    });
  });

  it("takes an earlier operation that wrote only the trigger's own paths (Take over, then Finish)", async () => {
    const entries = [entry(runOf('t'), ['take-over-t', 'finish-t']), entry(runOf('b'), ['b'])];

    expect(await committed(entries, ['finish-t'], { subject: { taskId: 't' } })).toEqual({
      paths: [runOf('t')],
      held: undefined,
    });
  });

  it('holds the whole closure when an earlier operation also wrote another path', async () => {
    const entries = [
      entry(runOf('a'), ['start-a', 'return-a']),
      entry(DOCUMENT, ['start-a']),
      entry(runOf('b'), ['take-over-b']),
    ];

    const { paths, held } = await committed(entries, ['return-a'], { subject: { taskId: 'a' } });

    // The start's document cannot be separated from A's run record: nothing goes in A's name.
    expect(paths).toEqual([]);
    expect(held).toMatchObject({ inseparable: [DOCUMENT] });
    expect(held?.paths).toEqual([DOCUMENT, runOf('a')].sort());
  });

  it("holds an earlier operation's shared file and unrelated document with the trigger's", async () => {
    const entries = [
      entry(SPEC_RUN, ['earlier', 'finish-a']),
      entry(DOCUMENT, ['earlier']),
      entry(runOf('a'), ['earlier', 'finish-a']),
    ];

    const { paths, held } = await committed(entries, ['finish-a'], { subject: { taskId: 'a' } });

    expect(paths).toEqual([]);
    expect(held).toMatchObject({ inseparable: [DOCUMENT, SPEC_RUN].sort() });
  });

  it('never splits an operation that also wrote a document outside the execution state', () => {
    const entries = [entry(runOf('a'), ['finish-a']), entry(DOCUMENT, ['finish-a', 'edit'])];

    expect(plan(entries, ['finish-a'], { taskId: 'a' })).toMatchObject({
      closure: [DOCUMENT, runOf('a')].sort(),
      inseparable: [],
    });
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

    expect(await committed(entries, ['create-a'], { moved: ['a'] })).toEqual({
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

    const { paths, held } = await committed(entries, ['create-a'], { moved: ['a', 'b'] });

    // The run record holds this commit's own operation, whose Task waits with the index: it waits
    // too, so HEAD never shows the run past a step whose Tasks it lacks. Nothing is committed.
    expect(paths).toEqual([]);
    expect(held).toMatchObject({ shared: [SPEC_RUN, INDEX].sort() });
    expect(held?.paths).toEqual([INDEX, SPEC_RUN, manifestOf('a'), runOf('a')].sort());
  });

  it('hold the run record when an edited file of the commit’s own operation is held', async () => {
    const entries = [entry(SPEC_RUN, ['finish']), entry(DOCUMENT, ['finish'])];

    const { paths, held } = await committed(entries, ['finish'], {
      initial: { edited: [DOCUMENT], paths: [DOCUMENT] },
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

    expect(await committed(entries, ['edit-a'], { moved: ['b'] })).toEqual({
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

    const { paths, held } = await committed(entries, ['finish-a'], { subject: { taskId: 'a' } });

    expect(paths).toEqual([runOf('a')]);
    expect(held).toMatchObject({ shared: [SPEC_RUN], paths: [SPEC_RUN] });
  });

  it("hold the run record an earlier operation of another subject wrote alone, and commit the Task's own file", async () => {
    // A (the Specification run) wrote only the run record; Task B's finish writes its own record and
    // the run record. The run record holds A's change: it is held. B's own record goes (shared files
    // join no operations, the accepted partial rule; B's operation has no other held file).
    const entries = [entry(SPEC_RUN, ['spec-a', 'finish-b']), entry(runOf('b'), ['finish-b'])];

    const { paths, held } = await committed(entries, ['finish-b'], { subject: { taskId: 'b' } });

    expect(paths).toEqual([runOf('b')]);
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

    expect(
      foreignSharedOf(
        entries,
        new Set([SPEC_RUN]),
        new Set([SPEC_RUN, runOf('a')]),
        new Set(['finish-a']),
      ),
    ).toEqual([SPEC_RUN]);
  });
});

describe('startCommitPathsOf', () => {
  const start = (
    entries: LedgerEntry[],
    subject: { taskId?: string },
    pending = new Set<string>(),
  ) => startCommitPathsOf({ ledger: entries, directory: DIR, pending, subject });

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

describe('the agent notes an ended attempt left (ADR 0031)', () => {
  const byTurn = (operationId: string, executionId: string) => ({
    executions: [{ operationId, executionId }],
  });
  const entries = [
    entry(noteOf('n-ended'), ['note-1'], byTurn('note-1', 'ended-turn')),
    entry(noteOf('n-open'), ['note-2'], byTurn('note-2', 'open-turn')),
    entry(runOf('a'), ['start-a']),
  ];

  it("are taken by an owner's commit, never a pending attempt's", () => {
    const pending = new Set(['open-turn']);

    expect(orphanNoteOperationsOf(entries, DIR, pending)).toEqual(['note-1']);
    expect(orphanNoteOperationsOf(entries, DIR, undefined)).toEqual([]);
    expect(
      startCommitPathsOf({ ledger: entries, directory: DIR, pending, subject: { taskId: 'a' } }),
    ).toEqual({ operationIds: ['start-a', 'note-1'], paths: [noteOf('n-ended'), runOf('a')] });
    // With no operation of the owner's own, the start still takes the ended attempt's note.
    expect(
      startCommitPathsOf({ ledger: entries, directory: DIR, pending, subject: { taskId: 'b' } }),
    ).toEqual({ operationIds: ['note-1'], paths: [noteOf('n-ended')] });
  });

  it('are left when their operation wrote anything else, or an owner wrote them', () => {
    const mixed = [
      entry(noteOf('n'), ['op'], byTurn('op', 'ended-turn')),
      entry(DOCUMENT, ['op'], byTurn('op', 'ended-turn')),
      entry(noteOf('m'), ['owner-op']),
    ];

    expect(orphanNoteOperationsOf(mixed, DIR, new Set())).toEqual([]);
  });

  it("take a lifecycle event of an ended attempt's note change (ADR 0032), never a pending attempt's", () => {
    // An attempt resolved a note and was taken over: its event file is a notes-only orphan the
    // owner's next commit takes. A Turn whose attempt commit is still pending keeps its event.
    const events = [
      entry(noteOf('n.e-ended'), ['e-ended'], byTurn('e-ended', 'ended-turn')),
      entry(noteOf('n.e-open'), ['e-open'], byTurn('e-open', 'open-turn')),
    ];

    expect(orphanNoteOperationsOf(events, DIR, new Set(['open-turn']))).toEqual(['e-ended']);
    expect(
      startCommitPathsOf({
        ledger: events,
        directory: DIR,
        pending: new Set(['open-turn']),
        subject: {},
      }),
    ).toEqual({ operationIds: ['e-ended'], paths: [noteOf('n.e-ended')] });
  });

  it("take a Session's ad-hoc note (no attempt, so never pending) without that Session's documents", () => {
    // Automatic commits off: the ad-hoc Turn saved a document and recorded a note (its operation id
    // is the note id); no attempt commit ever waits for an ad-hoc Turn.
    const adHoc = [
      entry(noteOf('n-chat'), ['n-chat'], byTurn('n-chat', 'chat-turn')),
      entry(DOCUMENT, ['save-1'], byTurn('save-1', 'chat-turn')),
    ];

    expect(orphanNoteOperationsOf(adHoc, DIR, new Set(['open-turn']))).toEqual(['n-chat']);
    expect(
      startCommitPathsOf({ ledger: adHoc, directory: DIR, pending: new Set(), subject: {} }),
    ).toEqual({ operationIds: ['n-chat'], paths: [noteOf('n-chat')] });
  });
});

describe("the owner's decision about a finding (ADR 0040)", () => {
  const decisionOf = (task: string) => `${DIR}/.execution/history/tasks/${task}/F1.decision.yaml`;
  const turn = { executions: [{ operationId: 'agent-start', executionId: 'open-turn' }] };
  const pending = new Set(['open-turn']);

  it("is committed alone while an agent's attempt of its run is open", () => {
    const { entries } = foldRunRecords(
      [entry(runOf('a'), ['agent-start'], turn), entry(decisionOf('a'), ['decide'])],
      DIR,
    );
    const planned = planOwnerCommit({
      entries,
      directory: DIR,
      operationIds: ['decide'],
      subject: { taskId: 'a' },
      pending,
    });

    expect(planned.closure).toEqual([decisionOf('a')]);
    expect([...planned.authored]).toEqual([runOf('a')]);
  });

  it('goes with its run while another history entry of the run is uncommitted', () => {
    const history = `${DIR}/.execution/history/tasks/a/000001.yaml`;
    const { entries, expand } = foldRunRecords(
      [
        entry(runOf('a'), ['finish']),
        entry(history, ['finish']),
        entry(decisionOf('a'), ['decide']),
      ],
      DIR,
    );

    expect(entries.map(({ path }) => path)).toEqual([runOf('a')]);
    expect(expand([runOf('a')])).toEqual([decisionOf('a'), history, runOf('a')].sort());
    expect(leftDecisionOperationsOf(entries, DIR)).toEqual([]);
  });

  it("left uncommitted goes with the start of another Task's attempt, never one an agent wrote", () => {
    const left = [entry(runOf('a'), ['agent-start'], turn), entry(decisionOf('a'), ['decide'])];
    expect(
      startCommitPathsOf({ ledger: left, directory: DIR, pending, subject: { taskId: 'b' } }),
    ).toEqual({ operationIds: ['decide'], paths: [decisionOf('a')] });

    const written = entry(decisionOf('a'), ['op'], {
      executions: [{ operationId: 'op', executionId: 'ended-turn' }],
    });
    expect(leftDecisionOperationsOf([written], DIR)).toEqual([]);
  });
});

describe('a run and its history entries', () => {
  const entryOf = (task: string, sequence: number) =>
    `${DIR}/.execution/history/tasks/${task}/00000${String(sequence)}.yaml`;
  const specEntry = `${DIR}/.execution/history/specification/000001.yaml`;

  it('are one entry of the plan, expanded to the files of the ledger', () => {
    const byTurn = { executions: [{ operationId: 'finish-1', executionId: 'exec-1' }] };
    const { entries, expand } = foldRunRecords(
      [
        entry(entryOf('a', 1), ['finish-1'], byTurn),
        entry(entryOf('a', 2), ['finish-2']),
        entry(runOf('a'), ['finish-1', 'start-2', 'finish-2'], byTurn),
        entry(DOCUMENT, ['save']),
      ],
      DIR,
    );

    expect(entries).toMatchObject([
      {
        path: runOf('a'),
        operationIds: ['finish-1', 'start-2', 'finish-2'],
        operationCount: 3,
        executions: byTurn.executions,
        authors: { executions: ['exec-1'], unattributed: true },
      },
      { path: DOCUMENT },
    ]);
    expect(expand([DOCUMENT, runOf('a')])).toEqual([
      entryOf('a', 1),
      entryOf('a', 2),
      runOf('a'),
      DOCUMENT,
    ]);
  });

  it('keep what a run forgot, and stand for a state file that is committed already', () => {
    const { entries, expand } = foldRunRecords(
      [entry(entryOf('a', 1), ['finish-51'], { operationCount: 51 })],
      DIR,
    );

    expect(entries).toMatchObject([{ path: runOf('a'), operationCount: 2 }]);
    expect(expand([runOf('a')])).toEqual([entryOf('a', 1)]);
  });

  it('let a finish take an earlier uncommitted finish of the same subject', async () => {
    const ledger = [
      entry(SPEC_RUN, ['finish-1', 'start-2', 'finish-2']),
      entry(specEntry, ['finish-1']),
      entry(specEntry.replace('1.yaml', '2.yaml'), ['finish-2']),
    ];
    const { entries, expand } = foldRunRecords(ledger, DIR);
    const { paths, held } = await committed([...entries], ['finish-2']);

    expect(held).toBeUndefined();
    expect(expand(paths)).toEqual(ledger.map((file) => file.path).sort());
  });

  it("go with the start's commit of the owner's earlier operations", () => {
    expect(
      startCommitPathsOf({
        ledger: [entry(runOf('a'), ['finish-1']), entry(entryOf('a', 1), ['finish-1'])],
        directory: DIR,
        pending: new Set(),
        subject: { taskId: 'a' },
      }),
    ).toEqual({ operationIds: ['finish-1'], paths: [entryOf('a', 1), runOf('a')] });
  });
});
