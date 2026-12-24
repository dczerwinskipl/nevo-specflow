import type { AgentNote, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { TASK_MAIN_DOCUMENT, type TaskManifest } from '../../tasks/resource/model';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { inspectActions } from './actions';
import { finishStep } from './finish';
import { withoutWorkflowGates } from '../../definitions/testing-gates';
import {
  SEED_BREAKDOWN_WORKFLOW,
  SPEC,
  memoryDependencies,
  owner,
  positionOf,
  shippedSeedDefinitionFiles,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  work,
  type Dependencies,
} from './operations.test-support';

/**
 * The shipped seed's `notes` gate on the breakdown (#374): no open note about the whole
 * Specification, judged on the state the finish leaves (its cancelled drafts), atomically.
 */

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  const loaded = await loadDefinitions(
    new MemoryDefinitionSource(await shippedSeedDefinitionFiles()),
    createDefaultDefinitionRegistry(),
  );
  expect([...(loaded.invalid.get('workflow') ?? [])]).toEqual([]);
  catalogue = resolveExecutionCatalogue(loaded);
});

const noteId = (n: number) => `0b9a8c7d-6e5f-4a3b-9c2d-${String(n).padStart(12, '0')}`;
const eventId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A note of the breakdown's first attempt about `taskId`, or the whole Specification. */
const note = (n: number, taskId?: string): AgentNote => ({
  ...agentNote(noteId(n), `2026-11-05T09:0${String(n)}:00.000Z`),
  title: `Note ${String(n)}`,
  ...(taskId !== undefined ? { target: { taskId } } : {}),
});

/** Drafts of the breakdown with their scope written, so the seed's drafts gate holds. */
async function seedWrittenDrafts(dependencies: Dependencies, ids: readonly string[]) {
  const snapshot = await dependencies.store.read(SPEC);
  await dependencies.store.apply(SPEC, {
    index: {
      expected: snapshot.index?.revision ?? null,
      next: { tasks: ids.map((id) => ({ id })) },
    },
    manifests: ids.map((id) => {
      const manifest: TaskManifest = {
        id,
        title: id.toUpperCase(),
        type: 'implementation',
        status: 'draft',
        dependsOn: [],
        origin: { kind: 'produced', step: 'breakdown', attempt: 1 },
        documents: [{ ...TASK_MAIN_DOCUMENT }],
      };

      return { taskId: id, expected: null, next: manifest };
    }),
    documents: ids.map((id) => ({ taskId: id, path: 'task.md', text: `# ${id}\n` })),
  });
  for (const id of ids) {
    dependencies.references.gateDocuments.push({
      taskId: id,
      type: 'task',
      id: 'task',
      present: true,
      text: `# ${id}`,
    });
  }
}

async function record(
  dependencies: Dependencies,
  notes: readonly AgentNote[],
  noteEvents: readonly AgentNoteEvent[] = [],
) {
  await dependencies.store.apply(SPEC, { notes, noteEvents });
}

const finishBreakdown = (dependencies: Dependencies, ids: readonly string[]) =>
  finishStep(dependencies, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: { tasks: ids.map((id) => ({ id, title: id.toUpperCase(), type: 'implementation' })) },
    actor: owner,
  });

/** The owner works on the breakdown, so the projection offers them its finish. */
async function toBreakdown(dependencies: Dependencies) {
  for (let index = 0; index < 3; index += 1) {
    await work(dependencies, specification);
  }

  await startSpecification(dependencies, owner);
}

async function stateOf(dependencies: Dependencies) {
  return {
    snapshot: structuredClone(await dependencies.store.read(SPEC)),
    applied: dependencies.store.applied.length,
  };
}

async function refusalOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toMatchObject({ code: 'WORKFLOW_GATE_UNSATISFIED', phase: 'exit' });

  return error as { message: string; gates: readonly unknown[] };
}

describe('the notes gate of the breakdown (scope: specification)', () => {
  it('refuses the finish while a note about the whole Specification is open, and passes once it is moved to a Task', async () => {
    const dependencies = memoryDependencies(catalogue);
    await toBreakdown(dependencies);
    await seedWrittenDrafts(dependencies, ['api']);
    // A note about the Task does not hold the breakdown; one about the Specification does.
    await record(dependencies, [note(1), note(2, 'api')]);
    const before = await stateOf(dependencies);

    const refusal = await refusalOf(finishBreakdown(dependencies, ['api']));

    expect(refusal.gates).toEqual([
      {
        id: 'specification-notes',
        type: 'notes',
        label: 'No agent note about the whole Specification is open',
        labelDeclared: false,
        noteScope: 'specification',
        scope: { kind: 'specification', specId: SPEC },
        status: 'unsatisfied',
        openCount: 1,
        notes: [{ noteId: noteId(1), kind: 'issue', title: 'Note 1' }],
      },
    ]);
    expect(refusal.message).toContain(`${noteId(1)} "Note 1"`);
    expect(refusal.message).toContain(`\`notes resolve ${SPEC} <note-id>`);
    expect(refusal.message).toContain(`\`notes reject ${SPEC} <note-id>`);
    expect(refusal.message).toContain(`\`notes edit ${SPEC} <note-id> --target-task <task-id>\``);
    expect(await stateOf(dependencies)).toEqual(before);

    // The projection shows the same gate on the result before the finish is tried.
    const projection = await inspectActions(dependencies, specification);
    expect(projection.actions.finish?.transitions[0]).toMatchObject({
      id: 'proposed',
      unavailable: 'gate-unsatisfied',
    });
    expect(projection.actions.finish?.transitions[0]?.gates).toContainEqual(
      expect.objectContaining({ id: 'specification-notes', status: 'unsatisfied', openCount: 1 }),
    );

    await record(
      dependencies,
      [],
      [
        agentNoteEvent(eventId(1), noteId(1), '2026-11-05T11:00:00.000Z', {
          kind: 'retarget',
          targetTaskId: 'api',
        }),
      ],
    );
    await finishBreakdown(dependencies, ['api']);
    expect(await positionOf(dependencies, specification)).toMatchObject({
      step: 'breakdown-review',
    });
  });

  it('judges the state the finish leaves: a draft it cancels reopens a resolution and lets a note about it fall back, atomically', async () => {
    const dependencies = memoryDependencies(catalogue);
    await toBreakdown(dependencies);
    await seedWrittenDrafts(dependencies, ['api', 'cli']);
    await record(
      dependencies,
      [note(1, 'cli'), note(2)],
      [
        agentNoteEvent(eventId(1), noteId(2), '2026-11-05T11:00:00.000Z', {
          kind: 'resolve',
          resolution: 'task-created',
          reason: 'The cli Task covers it.',
          taskId: 'cli',
        }),
      ],
    );
    const projection = await inspectActions(dependencies, specification);
    expect(projection.actions.finish?.transitions[0]?.gates).toContainEqual(
      expect.objectContaining({ id: 'specification-notes', status: 'satisfied' }),
    );
    const before = await stateOf(dependencies);

    // Leaving cli out of the list cancels it: both notes are Specification-level open work then.
    const refusal = await refusalOf(finishBreakdown(dependencies, ['api']));

    expect(refusal.gates).toEqual([
      expect.objectContaining({
        id: 'specification-notes',
        openCount: 2,
        notes: [
          {
            noteId: noteId(1),
            kind: 'issue',
            title: 'Note 1',
            fallback: { reason: 'task-cancelled', taskId: 'cli', taskTitle: 'CLI' },
          },
          { noteId: noteId(2), kind: 'issue', title: 'Note 2' },
        ],
      }),
    ]);
    expect(refusal.message).toContain(`${noteId(1)} "Note 1"; about Task cli, which was cancelled`);
    // Nothing of the finish was applied: cli is still a draft, the run still at the breakdown.
    expect(await stateOf(dependencies)).toEqual(before);

    await finishBreakdown(dependencies, ['api', 'cli']);
    expect(await positionOf(dependencies, specification)).toMatchObject({
      step: 'breakdown-review',
    });
  });

  it('reads the notes once for one projection, for the attention and the gate alike', async () => {
    const dependencies = memoryDependencies(catalogue);
    await toBreakdown(dependencies);
    await seedWrittenDrafts(dependencies, ['api']);
    await record(dependencies, [note(1)]);
    const readNotes = dependencies.store.readNotes.bind(dependencies.store);
    let reads = 0;
    dependencies.store.readNotes = (specId) => {
      reads += 1;

      return readNotes(specId);
    };

    for (const expected of [1, 2]) {
      const { actions } = await inspectActions(dependencies, specification);
      expect(JSON.stringify(actions?.finish)).toContain(noteId(1));
      expect(reads).toBe(expected);
    }
  });

  it('judges a note past the first 500', async () => {
    const dependencies = memoryDependencies(catalogue);
    await toBreakdown(dependencies);
    await seedWrittenDrafts(dependencies, ['api']);
    const handled = Array.from({ length: 550 }, (_, index) => index + 10);
    await record(
      dependencies,
      [
        ...handled.map((n) => ({ ...note(1), id: noteId(n) })),
        { ...note(1), id: noteId(9999), createdAt: '2026-11-05T09:59:00.000Z' },
      ],
      handled.map((n) =>
        agentNoteEvent(eventId(n), noteId(n), '2026-11-05T09:30:00.000Z', {
          kind: 'reject',
          reason: 'Not worth it.',
        }),
      ),
    );

    const refusal = await refusalOf(finishBreakdown(dependencies, ['api']));

    expect(refusal.gates).toEqual([
      expect.objectContaining({
        openCount: 1,
        notes: [expect.objectContaining({ noteId: noteId(9999) })],
      }),
    ]);
  });
});

describe('the notes gate of the acceptance (scope: all)', () => {
  it('refuses the acceptance while a note about a finished Task is open, and passes once it is rejected', async () => {
    // The seed without the breakdown's gates (the drafts and the notes gate): this case is about
    // the acceptance's own gate, in a workflow that lets the run complete with open notes (else the
    // completion guard answers first).
    const files = await shippedSeedDefinitionFiles();
    files[SEED_BREAKDOWN_WORKFLOW] = `${withoutWorkflowGates(files[SEED_BREAKDOWN_WORKFLOW] ?? '', [
      'draft-scopes',
      'specification-notes',
    ]).trimEnd()}\nopenNotesAtCompletion: allow\n`;
    const loaded = await loadDefinitions(
      new MemoryDefinitionSource(files),
      createDefaultDefinitionRegistry(),
    );
    const dependencies = memoryDependencies(resolveExecutionCatalogue(loaded));
    await specificationWithTasks(dependencies);
    for (const taskId of ['api', 'screen']) {
      await work(dependencies, task(taskId));
      await work(dependencies, task(taskId), { result: 'pass' });
    }

    await startSpecification(dependencies, owner);
    // Recorded about api, whose work has finished since: about the whole Specification now.
    await record(dependencies, [note(1, 'api')]);
    const before = await stateOf(dependencies);

    const accept = () =>
      finishStep(dependencies, {
        subject: specification,
        step: 'acceptance',
        attempt: 1,
        input: {},
        actor: owner,
      });
    const refusal = await refusalOf(accept());

    expect(refusal.gates).toEqual([
      expect.objectContaining({
        id: 'all-notes',
        noteScope: 'all',
        status: 'unsatisfied',
        openCount: 1,
        notes: [
          {
            noteId: noteId(1),
            kind: 'issue',
            title: 'Note 1',
            fallback: { reason: 'task-finished', taskId: 'api', taskTitle: 'API' },
          },
        ],
      }),
    ]);
    expect(refusal.message).toContain(`${noteId(1)} "Note 1"; about Task api, which finished`);
    expect(await stateOf(dependencies)).toEqual(before);
    const projection = await inspectActions(dependencies, specification);
    expect(projection.actions.finish?.transitions[0]).toMatchObject({
      id: 'accepted',
      unavailable: 'gate-unsatisfied',
    });

    await record(
      dependencies,
      [],
      [
        agentNoteEvent(eventId(1), noteId(1), '2026-11-05T11:00:00.000Z', {
          kind: 'reject',
          reason: 'Not worth doing.',
        }),
      ],
    );
    await accept();
    expect(await positionOf(dependencies, specification)).toMatchObject({
      state: 'terminal',
      outcome: 'completed',
    });
  });
});
