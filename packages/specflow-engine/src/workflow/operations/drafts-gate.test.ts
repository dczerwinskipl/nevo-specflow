import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { generatedTaskMainDocument, initialTaskDocument } from '../../tasks/resource/codec';
import { TASK_MAIN_DOCUMENT, type TaskManifest } from '../../tasks/resource/model';
import { memoryAgentDependencies } from '../agent/memory.test-support';
import { proposeAgentFinish, readAgentAttempt } from '../agent/proposal/propose';
import { startAgentAttempt } from '../agent/start';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import type { AgentActor } from '../state/model';
import { inspectActions } from './actions';
import { finishStep } from './finish';
import {
  SPEC,
  claude,
  memoryDependencies,
  owner,
  positionOf,
  runToBreakdown,
  seedDefinitionFiles,
  specification,
  startSpecification,
  work,
  type Dependencies,
} from './operations.test-support';
import { createTask } from './task-resource';

const GATE_LABEL = "Each draft Task's task.md is written, or its initial content accepted";

/** The seed Specification workflow whose breakdown needs each draft's task.md past its first text. */
async function draftsGatedCatalogue(): Promise<ExecutionCatalogue> {
  const files = await seedDefinitionFiles();
  const workflow = files['workflow/specification-standard.yaml'] ?? '';
  expect(workflow).toContain('    produces: tasks\n');
  files['workflow/specification-standard.yaml'] = workflow.replace(
    '    produces: tasks\n',
    [
      '    produces: tasks',
      '    exitGates:',
      '      - id: draft-scopes',
      `        label: "${GATE_LABEL}"`,
      '        type: document',
      '        documentType: task',
      '        scope: drafts',
      '        content: non-baseline',
      '',
    ].join('\n'),
  );
  const loaded = await loadDefinitions(
    new MemoryDefinitionSource(files),
    createDefaultDefinitionRegistry(),
  );
  // `task` (the type of task.md) is the Engine's own: no document-type definition is needed.
  expect([...(loaded.invalid.get('workflow') ?? [])]).toEqual([]);

  return resolveExecutionCatalogue(loaded);
}

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await draftsGatedCatalogue();
});

/** A draft of the breakdown as the agent's Turn left it: its task.md written, or still generated. */
interface SeededDraft {
  readonly id: string;
  readonly written: boolean;
  readonly attempt?: number;
}

/**
 * Drafts the breakdown step owns, as its attempt's Turn created them (`tasks create`, with or
 * without `--content-file`), and their task.md as the gate reads it from disk.
 */
async function seedDrafts(dependencies: Dependencies, drafts: readonly SeededDraft[]) {
  const snapshot = await dependencies.store.read(SPEC);
  await dependencies.store.apply(SPEC, {
    index: {
      expected: snapshot.index?.revision ?? null,
      next: {
        tasks: [...(snapshot.index?.value.tasks ?? []), ...drafts.map(({ id }) => ({ id }))],
      },
    },
    manifests: drafts.map((draft) => {
      const text = textOf(draft);
      const manifest: TaskManifest = {
        id: draft.id,
        title: draft.id.toUpperCase(),
        type: 'implementation',
        status: 'draft',
        dependsOn: [],
        origin: { kind: 'produced', step: 'breakdown', attempt: draft.attempt ?? 1 },
        documents: [draft.written ? { ...TASK_MAIN_DOCUMENT } : generatedTaskMainDocument(text)],
      };

      return { taskId: draft.id, expected: null, next: manifest };
    }),
    documents: drafts.map((draft) => ({ taskId: draft.id, path: 'task.md', text: textOf(draft) })),
  });
  for (const draft of drafts) {
    gateDocument(dependencies, draft.id, draft.written);
  }
}

const textOf = (draft: SeededDraft): string =>
  draft.written
    ? `# ${draft.id}\n\n## Scope\n\nWhat ${draft.id} delivers.\n`
    : initialTaskDocument({ title: draft.id.toUpperCase() });

/** The task.md of a Task as the gate reads it on disk (`baseline` while it is the first text). */
function gateDocument(dependencies: Dependencies, taskId: string, written: boolean): void {
  const documents = dependencies.references.gateDocuments;
  const at = documents.findIndex((document) => document.taskId === taskId);
  const document = {
    taskId,
    type: 'task',
    id: 'task',
    present: true,
    text: `# ${taskId}`,
    ...(written ? {} : { baseline: true as const }),
  };
  if (at >= 0) {
    documents.splice(at, 1, document);
  } else {
    documents.push(document);
  }
}

const proposal = (id: string) => ({ id, title: `${id.toUpperCase()} v2`, type: 'implementation' });

const finishBreakdown = (dependencies: Dependencies, ids: readonly string[], attempt = 1) =>
  finishStep(dependencies, {
    subject: specification,
    step: 'breakdown',
    attempt,
    input: { tasks: ids.map(proposal) },
    actor: claude,
  });

/** Everything a finish could change: the stored records and what was applied, before and after. */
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

  return error as { message: string; gates: readonly { drafts?: readonly unknown[] }[] };
}

describe('a drafts gate of the breakdown (content: non-baseline)', () => {
  it('refuses a first breakdown whose drafts only the --tasks-file creates, and applies nothing of it', async () => {
    const dependencies = memoryDependencies(catalogue);
    await runToBreakdown(dependencies);
    const before = await stateOf(dependencies);

    const refusal = await refusalOf(finishBreakdown(dependencies, ['api', 'cli']));

    expect(refusal.gates).toEqual([
      expect.objectContaining({
        id: 'draft-scopes',
        label: GATE_LABEL,
        scope: { kind: 'drafts', specId: SPEC },
        status: 'unsatisfied',
        reason: 'content-baseline',
        drafts: [
          { taskId: 'api', title: 'API v2', documentId: 'task', reason: 'content-baseline' },
          { taskId: 'cli', title: 'CLI v2', documentId: 'task', reason: 'content-baseline' },
        ],
      }),
    ]);
    expect(refusal.message).toContain('Task api "API v2" (task.md: content-baseline)');
    expect(refusal.message).toContain('Task cli "CLI v2" (task.md: content-baseline)');
    expect(refusal.message).toMatch(/specs documents save .* --task <task-id>/u);
    expect(refusal.message).toMatch(/tasks create --content-file/u);
    expect(refusal.message).toMatch(/specs documents accept-initial .* --task <task-id>/u);
    // Nothing of the finish exists: no Task, no transition, no record written.
    expect(await stateOf(dependencies)).toEqual(before);
    expect(before.snapshot.index).toBeUndefined();
    expect(await positionOf(dependencies, specification)).toEqual({
      state: 'active',
      step: 'breakdown',
      attempt: 1,
    });
  });

  it('refuses a mix of five Tasks when one fails, leaving all five as they were', async () => {
    const dependencies = memoryDependencies(catalogue);
    await runToBreakdown(dependencies);
    await seedDrafts(dependencies, [
      { id: 'a1', written: true },
      { id: 'a2', written: true },
      { id: 'a3', written: true },
      { id: 'a4', written: true },
    ]);
    const before = await stateOf(dependencies);

    // Four revised drafts with their scope written, and a fifth only the list creates.
    const refusal = await refusalOf(finishBreakdown(dependencies, ['a1', 'a2', 'a3', 'a4', 'a5']));

    expect(refusal.gates[0]?.drafts).toEqual([
      { taskId: 'a5', title: 'A5 v2', documentId: 'task', reason: 'content-baseline' },
    ]);
    // a5 does not exist, a1..a4 keep their definition (no title revised), the run is where it was.
    expect(await stateOf(dependencies)).toEqual(before);
    expect(before.snapshot.index?.value.tasks.map(({ id }) => id)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
    ]);
    expect(before.snapshot.manifests.map((entry) => entry.value.title)).toEqual([
      'A1',
      'A2',
      'A3',
      'A4',
    ]);
  });

  it('refuses five new Tasks at once and creates none of them', async () => {
    const dependencies = memoryDependencies(catalogue);
    await runToBreakdown(dependencies);
    const before = await stateOf(dependencies);

    const refusal = await refusalOf(finishBreakdown(dependencies, ['b1', 'b2', 'b3', 'b4', 'b5']));

    expect(refusal.gates[0]?.drafts).toHaveLength(5);
    expect(await stateOf(dependencies)).toEqual(before);
  });

  it('judges revised drafts by their task.md, and lets the finish through once it is accepted', async () => {
    const dependencies = memoryDependencies(catalogue);
    await runToBreakdown(dependencies);
    await seedDrafts(dependencies, [
      { id: 'api', written: true },
      { id: 'cli', written: false },
    ]);
    const before = await stateOf(dependencies);

    const refusal = await refusalOf(finishBreakdown(dependencies, ['api', 'cli']));
    expect(refusal.gates[0]?.drafts).toEqual([
      { taskId: 'cli', title: 'CLI v2', documentId: 'task', reason: 'content-baseline' },
    ]);
    expect(await stateOf(dependencies)).toEqual(before);

    // The initial content of cli's task.md is accepted (or written): the same finish passes.
    gateDocument(dependencies, 'cli', true);
    await expect(finishBreakdown(dependencies, ['api', 'cli'])).resolves.toMatchObject({
      transition: 'proposed',
      createdTasks: [],
      position: { state: 'ready', step: 'breakdown-review' },
    });
  });

  it('does not judge a draft the finish removes, a manual draft, or an empty set of drafts', async () => {
    const dependencies = memoryDependencies(catalogue);
    await runToBreakdown(dependencies);
    await createTask(dependencies, {
      specId: SPEC,
      taskId: 'by-hand',
      title: 'By hand',
      type: 'implementation',
      actor: owner,
    });
    gateDocument(dependencies, 'by-hand', false);
    await seedDrafts(dependencies, [
      { id: 'api', written: true },
      { id: 'old', written: false },
    ]);

    // `old` is left out (cancelled), `by-hand` is the owner's: neither is judged.
    await expect(finishBreakdown(dependencies, ['api'])).resolves.toMatchObject({
      transition: 'proposed',
    });
    const tasks = (await dependencies.store.read(SPEC)).manifests.map((entry) => [
      entry.value.id,
      entry.value.status,
    ]);
    expect(tasks).toEqual(
      expect.arrayContaining([
        ['by-hand', 'draft'],
        ['api', 'draft'],
        ['old', 'cancelled'],
      ]),
    );
  });

  it('lets a breakdown with no drafts at all finish', async () => {
    const dependencies = memoryDependencies(catalogue);
    await runToBreakdown(dependencies);

    await expect(finishBreakdown(dependencies, [])).resolves.toMatchObject({
      transition: 'proposed',
    });
  });

  it('judges the drafts again in a retried attempt after the review asked for changes', async () => {
    const dependencies = memoryDependencies(catalogue);
    await runToBreakdown(dependencies);
    await seedDrafts(dependencies, [{ id: 'api', written: true }]);
    await finishBreakdown(dependencies, ['api']);
    await work(dependencies, specification, { result: 'fail', feedback: 'Split the API.' }, owner);
    await startSpecification(dependencies);
    expect(await positionOf(dependencies, specification)).toMatchObject({
      step: 'breakdown',
      attempt: 2,
    });
    const before = await stateOf(dependencies);

    // Attempt 2 keeps the attempt-1 draft and adds one only its list creates.
    const refusal = await refusalOf(finishBreakdown(dependencies, ['api', 'api-read'], 2));
    expect(refusal.gates[0]?.drafts).toEqual([
      { taskId: 'api-read', title: 'API-READ v2', documentId: 'task', reason: 'content-baseline' },
    ]);
    expect(await stateOf(dependencies)).toEqual(before);

    await expect(finishBreakdown(dependencies, ['api'], 2)).resolves.toMatchObject({
      transition: 'proposed',
    });
  });

  it("is shown on the finish and names each failing draft's task.md as needed to finish", async () => {
    const dependencies = memoryDependencies(catalogue);
    // The owner works on the breakdown: the projection offers them its finish.
    for (let index = 0; index < 3; index += 1) {
      await work(dependencies, specification);
    }

    await startSpecification(dependencies, owner);
    await seedDrafts(dependencies, [
      { id: 'api', written: true },
      { id: 'cli', written: false },
    ]);

    const projection = await inspectActions(dependencies, specification);
    expect(projection.actions.finish?.transitions[0]).toMatchObject({
      id: 'proposed',
      unavailable: 'gate-unsatisfied',
      gates: [
        {
          id: 'draft-scopes',
          status: 'unsatisfied',
          drafts: [{ taskId: 'cli', title: 'CLI', documentId: 'task', reason: 'content-baseline' }],
        },
      ],
    });
    expect(projection.documentRelations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: { kind: 'task', specId: SPEC, taskId: 'cli' },
          documentId: 'task',
          relation: 'needed-to-finish',
          blocksNow: true,
        }),
        expect.objectContaining({
          scope: { kind: 'task', specId: SPEC, taskId: 'api' },
          documentId: 'task',
          relation: 'used',
        }),
      ]),
    );
  });
});

describe("an agent's finish proposal under a drafts gate", () => {
  const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
  const planner: AgentActor = {
    class: 'agent',
    details: { archetype: 'task-planner', provider: 'claude', sessionId: 'session-p' },
  };

  it('is refused before anything is recorded: no proposal, no Task, no transition', async () => {
    const { dependencies, workflow } = memoryAgentDependencies(catalogue, ATTEMPT_ID);
    for (let index = 0; index < 3; index += 1) {
      await work(workflow, specification);
    }

    await startAgentAttempt(dependencies, {
      subject: specification,
      archetype: 'feature',
      actor: planner,
      expected: { step: 'breakdown' },
      workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
      turn: { invocationId: '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03', turnId: 'turn-1' },
    });
    // The planner drafted `api` with its scope (`tasks create --content-file`).
    await createTask(workflow, {
      specId: SPEC,
      taskId: 'api',
      title: 'API',
      type: 'implementation',
      document: '# API\n\n## Scope\n\nThe routes.\n',
      actor: planner,
      agentAttempt: { attemptId: ATTEMPT_ID },
    });
    workflow.references.gateDocuments.push({
      taskId: 'api',
      type: 'task',
      id: 'task',
      present: true,
      text: '# API',
    });
    const before = {
      snapshot: structuredClone(await workflow.store.read(SPEC)),
      applied: workflow.store.applied.length,
    };

    await refusalOf(
      proposeAgentFinish(dependencies, {
        turn: {
          attemptId: ATTEMPT_ID,
          invocationId: '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03',
          actor: planner,
          subject: specification,
          step: 'breakdown',
          attempt: 1,
        },
        input: { tasks: [proposal('api'), proposal('cli')] },
      }),
    );

    expect((await readAgentAttempt(dependencies, ATTEMPT_ID))?.proposal).toBeUndefined();
    expect({
      snapshot: structuredClone(await workflow.store.read(SPEC)),
      applied: workflow.store.applied.length,
    }).toEqual(before);
    expect(await positionOf(workflow, specification)).toMatchObject({
      state: 'active',
      step: 'breakdown',
      attempt: 1,
    });
  });
});
