import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { addAgentNote } from '../notes/add';
import { changeAgentNote } from '../notes/change';
import { listAgentNotes, readAgentNote } from '../notes/read';
import { createFilesystemWorkflowStore } from '../state/filesystem-store';
import { serializeAgentNoteEvent } from '../state/note-codec';
import { agentNoteEvent } from '../state/store-contract.test-support';
import { finishStep } from './finish';
import {
  SPEC,
  memoryDependencies,
  owner,
  positionOf,
  seedExecutionCatalogue,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  work,
} from './operations.test-support';
import { inspectActions } from './actions';
import { inspectExecution } from './inspect';
import type { WorkflowDependencies } from './loaded-execution';
import { setTaskStatus } from './task-status';

const NOTE = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const OTHER = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6e';
const PATH = `specs/export/.execution/notes/${NOTE}.yaml`;

let catalogue: ExecutionCatalogue;
let root: string;
let dependencies: WorkflowDependencies;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'unreadable-notes-')));
  await mkdir(join(root, 'state'), { recursive: true });
  await mkdir(join(root, 'spec'), { recursive: true });
  dependencies = {
    ...memoryDependencies(catalogue),
    store: createFilesystemWorkflowStore({
      stateRoot: join(root, 'state'),
      specificationDirectory: () => Promise.resolve(join(root, 'spec')),
      specificationPath: () => Promise.resolve('specs/export'),
    }),
  };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const addNote = (noteId: string, title: string) =>
  addAgentNote(dependencies, {
    turn: { kind: 'owner', specId: SPEC, actor: owner },
    noteId,
    input: { kind: 'issue', title, body: 'An empty list exports a header.' },
  });

const breakFile = () =>
  writeFile(join(root, 'spec', '.execution', 'notes', `${NOTE}.yaml`), 'not: [a note');

const cancel = (taskId: string) =>
  setTaskStatus(dependencies, {
    specId: SPEC,
    taskId,
    status: 'cancelled',
    reason: 'Not needed.',
    actor: owner,
  });

describe('a note file that does not read back', () => {
  it('stops no Task, and still stops the completion of the Specification', async () => {
    await specificationWithTasks(dependencies);
    await addNote(NOTE, 'Empty export');
    await breakFile();

    await work(dependencies, task('api'));
    await cancel('screen');
    await work(dependencies, task('api'), { result: 'pass' }, owner);
    expect(await positionOf(dependencies, specification)).toMatchObject({ step: 'acceptance' });

    await startSpecification(dependencies, owner);
    await expect(
      finishStep(dependencies, {
        subject: specification,
        step: 'acceptance',
        attempt: 1,
        input: {},
        actor: owner,
      }),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CORRUPT',
      message: expect.stringContaining(PATH) as string,
    });
    expect(
      (await inspectActions(dependencies, specification)).actions?.finish?.transitions[0],
    ).toMatchObject({ unavailable: 'notes-unreadable' });
  });

  it('is shown to the owner at every step, and leaves the readable notes usable', async () => {
    const items = async () => (await inspectExecution(dependencies, SPEC)).attention;
    const unreadable = {
      subject: specification,
      reason: 'notes-unreadable',
      action: 'review-notes',
      noteFiles: [{ noteId: NOTE, path: PATH, reason: expect.stringMatching(/.+/) as string }],
    };
    await startSpecification(dependencies);
    await addNote(NOTE, 'Empty export');
    await addNote(OTHER, 'Slow export');
    expect(await items()).toEqual([]);
    await breakFile();

    expect(await items()).toMatchObject([unreadable]);
    // One item beside the step's own state, never instead of it.
    expect((await inspectActions(dependencies, specification)).attention).toBeUndefined();
    const list = await listAgentNotes(dependencies, SPEC, { view: 'attention' });
    expect(list.notes.map((entry) => entry.note.id)).toEqual([OTHER]);
    expect(list.unreadable).toMatchObject([{ noteId: NOTE, path: PATH }]);
    expect(JSON.stringify(list.unreadable)).not.toContain(JSON.stringify(root).slice(1, -1));

    const reject = (noteId: string) =>
      changeAgentNote(dependencies, {
        by: { kind: 'owner', specId: SPEC, actor: owner },
        noteId,
        eventId: '1c9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d',
        change: { kind: 'reject', reason: 'Not worth it.' },
      });
    // Work on that note names the file instead of saying that there is no such note.
    for (const attempt of [reject(NOTE), readAgentNote(dependencies, SPEC, NOTE)]) {
      await expect(attempt).rejects.toMatchObject({
        code: 'WORKFLOW_STATE_CORRUPT',
        message: expect.stringContaining(PATH) as string,
      });
    }

    await reject(OTHER);
  });

  const event = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`;

  /** Two notes, the first with one change per entry: what it names as `previous` and `supersedes`. */
  async function withHistory(history: readonly [previous: number | null, supersedes?: number[]][]) {
    await specificationWithTasks(dependencies);
    await addNote(NOTE, 'Empty export');
    await addNote(OTHER, 'Slow export');
    for (const [index, [previous, supersedes]] of history.entries()) {
      const stored = agentNoteEvent(
        event(index + 1),
        NOTE,
        `2026-12-10T09:0${String(index)}:00.000Z`,
        undefined,
        previous === null ? null : event(previous),
      );
      await writeFile(
        join(root, 'spec', '.execution', 'notes', `${NOTE}.${stored.id}.yaml`),
        serializeAgentNoteEvent(
          supersedes === undefined ? stored : { ...stored, supersedes: supersedes.map(event) },
        ),
      );
    }

    return listAgentNotes(dependencies, SPEC);
  }

  it.each([
    ['name each other as the one before', [[2], [1]]],
    ['name themselves', [[1]]],
    ['name each other beside a readable history', [[2], [1], [null]]],
    ['supersede each other', [[null], [1, [3]], [1, [2]]]],
    ['supersede themselves', [[null, [1]]]],
  ] satisfies [string, [number | null, number[]?][]][])(
    'takes a note whose changes %s for unreadable, and nothing else',
    async (_name, history) => {
      const list = await withHistory(history);
      expect(list.notes.map((entry) => entry.note.id)).toEqual([OTHER]);
      expect(list.unreadable).toEqual(
        history.map((_, index) => ({
          noteId: NOTE,
          path: PATH.replace('.yaml', `.${event(index + 1)}.yaml`),
          reason: 'The changes of the note follow each other in a circle.',
          cause: { code: 'circle' },
        })),
      );
      expect((await inspectExecution(dependencies, SPEC)).attention).toMatchObject([
        { reason: 'notes-unreadable' },
      ]);
      expect((await inspectActions(dependencies, task('api'))).position.kind).toBe('not-started');
    },
  );

  it('reports a note whose changes name one that is not there, and nothing else', async () => {
    const list = await withHistory([[7], [1, [8]], [2]]);
    expect(list.notes.map((entry) => entry.note.id)).toEqual([OTHER]);
    const file = (n: number) => `${NOTE}.${event(n)}.yaml`;
    expect(list.unreadable).toEqual(
      [
        [1, 7],
        [2, 8],
      ].map(([named, missing]) => ({
        noteId: NOTE,
        path: PATH.replace(`${NOTE}.yaml`, file(named!)),
        reason: `The earlier change it follows is missing: ${file(missing!)}. It may not be committed or pulled yet: get it from the checkout where it was made, or restore it from Git. Only if it is lost everywhere, remove this file and check the note's status, which goes back to before the missing change.`,
        cause: { code: 'changes-missing', files: [file(missing!)] },
      })),
    );
  });

  it('holds the completion when the plan of a note is lost and only the part of one Task is left', async () => {
    await specificationWithTasks(dependencies);
    await addNote(NOTE, 'Empty export');
    await changeAgentNote(dependencies, {
      by: { kind: 'owner', specId: SPEC, actor: owner },
      noteId: NOTE,
      eventId: event(1),
      change: { kind: 'plan', taskIds: ['api', 'screen'] },
    });
    const notes = join(root, 'spec', '.execution', 'notes');
    await writeFile(
      join(notes, `${NOTE}.${event(2)}.yaml`),
      serializeAgentNoteEvent({
        ...agentNoteEvent(event(2), NOTE, '2999-01-01T00:00:00.000Z', undefined, event(1)),
        author: {
          kind: 'attempt',
          step: 'implement',
          attempt: 1,
          attemptId: 'attempt-api',
          sessionId: 's-1',
          taskId: 'api',
        },
      }),
    );
    const read = await readAgentNote(dependencies, SPEC, NOTE);
    expect(read.state).toMatchObject({
      status: 'open',
      plan: { tasks: [{ taskId: 'api', handled: true }, { taskId: 'screen' }] },
    });

    const plan = join(notes, `${NOTE}.${event(1)}.yaml`);
    const text = await readFile(plan, 'utf8');
    await rm(plan);
    expect(await listAgentNotes(dependencies, SPEC)).toMatchObject({
      notes: [],
      unreadable: [{ noteId: NOTE }],
    });
    expect((await inspectExecution(dependencies, SPEC)).attention).toMatchObject([
      { reason: 'notes-unreadable' },
    ]);

    // The repair the reason names: the file is back.
    await writeFile(plan, text);
    expect(await readAgentNote(dependencies, SPEC, NOTE)).toEqual(read);
  });
});
