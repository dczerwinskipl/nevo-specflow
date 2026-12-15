import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { generatedTaskMainDocument, initialTaskDocument } from '../../tasks/resource/codec';
import { TASK_MAIN_DOCUMENT, type TaskManifest } from '../../tasks/resource/model';
import { memoryAgentDependencies } from '../agent/memory.test-support';
import { confirmAgentResult } from '../agent/confirmation/confirmation';
import { finalizeAgentAttempt } from '../agent/finalize/finalize';
import { proposeAgentFinish, readAgentAttempt } from '../agent/proposal/propose';
import { startAgentAttempt } from '../agent/start';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import type { AgentActor } from '../state/model';
import { inspectActions } from './actions';
import { finishStep } from './finish';
import {
  SEED_BREAKDOWN_WORKFLOW,
  SEED_DRAFTS_GATE,
  SPEC,
  claude,
  memoryDependencies,
  owner,
  positionOf,
  runToBreakdown,
  shippedSeedDefinitionFiles,
  specification,
  startSpecification,
  work,
  type Dependencies,
} from './operations.test-support';
import { draftGateLines } from './step-context';
import { createTask } from './task-resource';

const GATE_LABEL = "Each draft Task's task.md is written, or its initial content accepted";

/** The shipped seed: its Breakdown needs each draft's task.md past its first text (#361). */
async function draftsGatedCatalogue(
  held = false,
  gate: string = SEED_DRAFTS_GATE,
): Promise<ExecutionCatalogue> {
  const files = await shippedSeedDefinitionFiles();
  const seed = files[SEED_BREAKDOWN_WORKFLOW] ?? '';
  expect(seed).toContain(SEED_DRAFTS_GATE);
  expect(seed).toContain(`        label: ${GATE_LABEL}\n`);
  // `held`: the owner confirms the breakdown's result (D17), so a proposal waits for Confirm.
  const gated = gate === SEED_DRAFTS_GATE ? seed : seed.replace(SEED_DRAFTS_GATE, gate);
  if (gate !== SEED_DRAFTS_GATE) {
    files['document-type/test-plan.yaml'] = TEST_PLAN_TYPE;
  }

  files[SEED_BREAKDOWN_WORKFLOW] = held
    ? gated.replace(
        '        label: Breakdown proposed\n',
        '        label: Breakdown proposed\n        confirmation: owner\n',
      )
    : gated;
  const loaded = await loadDefinitions(
    new MemoryDefinitionSource(files),
    createDefaultDefinitionRegistry(),
  );
  // `task` (the type of task.md) is the Engine's own: no document-type definition is needed.
  expect([...(loaded.invalid.get('workflow') ?? [])]).toEqual([]);

  return resolveExecutionCatalogue(loaded);
}

/**
 * The cross-cutting fixture of a drafts gate on another document type (#361 review): each draft
 * needs its own `test-plan` document with a Verification section, past its initial content. The UI
 * mirrors the status it yields in `testPlanDraftsGate` (projections.stories-support.ts).
 */
const TEST_PLAN_DRAFTS_GATE = [
  '    exitGates:',
  '      - { id: test-plan, type: document, documentType: test-plan, scope: drafts, content: non-baseline, requiredSections: [Verification] }',
  '',
].join('\n');
const TEST_PLAN_TYPE = [
  'kind: document-type',
  'schemaVersion: 1',
  'id: test-plan',
  'title: Test plan',
  'description: How a Task is verified.',
  'useWhen: A Task needs a written verification plan.',
  'instructions: List the checks that prove the Task done.',
  'defaultFilename: test-plan.md',
  '',
].join('\n');
const TEST_PLAN_LABEL =
  'Each draft Task has a "test-plan" document with Verification, written or its initial content accepted';

let catalogue: ExecutionCatalogue;
let heldCatalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await draftsGatedCatalogue();
  heldCatalogue = await draftsGatedCatalogue(true);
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
    // Each fix command is complete as written: the real Specification id and every required option.
    expect(refusal.message).toContain(
      `\`specs documents save ${SPEC} <document-id> --task <task-id> --expected-revision <revision> --content-file <file>\``,
    );
    expect(refusal.message).toContain(
      `\`specs documents accept-initial ${SPEC} <document-id> --task <task-id> --expected-revision <revision>\``,
    );
    expect(refusal.message).toContain(`\`specs documents list ${SPEC} --task <task-id>\``);
    // The agent planner is told to draft such Tasks first and list them, not the owner's way.
    expect(refusal.message).toContain(
      `create the draft first with its scope (\`tasks create ${SPEC} ... --content-file <file>\`), then list it`,
    );
    expect(refusal.message).not.toContain('leave it out of the `--tasks-file` list');
    // Nothing of the finish exists: no Task, no transition, no record written.
    expect(await stateOf(dependencies)).toEqual(before);
    expect(before.snapshot.index).toBeUndefined();
    expect(await positionOf(dependencies, specification)).toEqual({
      state: 'active',
      step: 'breakdown',
      attempt: 1,
    });
  });

  it('tells the owner to add Tasks by hand and keep them out of the --tasks-file list', async () => {
    const dependencies = memoryDependencies(catalogue);
    for (let index = 0; index < 3; index += 1) {
      await work(dependencies, specification);
    }

    await startSpecification(dependencies, owner);
    const before = await stateOf(dependencies);

    const refusal = await refusalOf(
      finishStep(dependencies, {
        subject: specification,
        step: 'breakdown',
        attempt: 1,
        input: { tasks: [proposal('api')] },
        actor: owner,
      }),
    );

    expect(refusal.message).toContain('Task api "API v2" (task.md: content-baseline)');
    // A Task the owner creates is manual: listing it would be refused, so the advice keeps it out.
    expect(refusal.message).toContain(
      `add it by hand instead (New task, or \`tasks create ${SPEC} ...\`, optionally with \`--content-file <file>\`) and leave it out of the \`--tasks-file\` list`,
    );
    expect(refusal.message).not.toContain('create the draft first');
    expect(await stateOf(dependencies)).toEqual(before);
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
        // The seed's notes gate (#374): no note is open.
        { id: 'specification-notes', type: 'notes', status: 'satisfied' },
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

describe('a drafts gate on another document type (test-plan)', () => {
  /** A draft's test-plan document as the gate reads it. */
  function testPlan(
    dependencies: Dependencies,
    taskId: string,
    text: string,
    baseline = false,
  ): void {
    dependencies.references.gateDocuments.push({
      taskId,
      type: 'test-plan',
      id: 'test-plan',
      present: true,
      text,
      ...(baseline ? { baseline: true as const } : {}),
    });
  }

  it('names the document type and both conditions in the brief, the CLI start and the refusal', async () => {
    const testPlanCatalogue = await draftsGatedCatalogue(false, TEST_PLAN_DRAFTS_GATE);
    const dependencies = memoryDependencies(testPlanCatalogue);
    const context = await runToBreakdown(dependencies);

    // The brief and the CLI start show these lines (`draftGateLines`), from the step context.
    const lines = draftGateLines(context.finish.tasks?.draftGates ?? [], SPEC);
    expect(lines).toEqual([
      'This step finishes only when each draft Task it leaves meets these conditions; otherwise the finish is refused, nothing of it is applied, and the refusal names the Tasks to fix:',
      `- ${TEST_PLAN_LABEL}.`,
      `Each draft Task needs its own "test-plan" document, with what the conditions above ask of it: add it to the Task (\`specs documents add ${SPEC} --task <task-id> --type test-plan --path <path> --content-file <file>\`), or write the one it has (\`specs documents save ${SPEC} <document-id> --task <task-id> --expected-revision <revision> --content-file <file>\`). A Task that only the \`--tasks-file\` creates has just its generated \`task.md\` and no "test-plan" document, so it does not pass. An agent planner creates such a draft first (\`tasks create\`), adds the document and then lists it; an owner adds Tasks by hand (New task or \`tasks create\`) and leaves them out of the \`--tasks-file\` list, as Tasks created by hand are not judged.`,
    ]);
    expect(lines.join('\n')).not.toContain('does not count as written');

    // api passes; cli has no test plan; web's is at its initial content; ops lacks the section.
    await seedDrafts(dependencies, [
      { id: 'api', written: true },
      { id: 'cli', written: true },
      { id: 'ops', written: true },
      { id: 'web', written: true },
    ]);
    testPlan(dependencies, 'api', '# Test plan\n\n## Verification\n\nRun the API tests.\n');
    testPlan(dependencies, 'web', '# Test plan\n\n## Verification\n', true);
    testPlan(dependencies, 'ops', '# Test plan\n\nSomething.\n');
    const before = await stateOf(dependencies);

    const refusal = await refusalOf(finishBreakdown(dependencies, ['api', 'cli', 'ops', 'web']));

    expect(refusal.gates).toEqual([
      {
        id: 'test-plan',
        type: 'document',
        label: TEST_PLAN_LABEL,
        labelDeclared: false,
        documentType: 'test-plan',
        requiredSections: ['Verification'],
        content: 'non-baseline',
        scope: { kind: 'drafts', specId: SPEC },
        status: 'unsatisfied',
        reason: 'no-document',
        drafts: [
          { taskId: 'cli', title: 'CLI v2', reason: 'no-document' },
          {
            taskId: 'ops',
            title: 'OPS v2',
            documentId: 'test-plan',
            reason: 'sections-missing',
            missingSections: ['Verification'],
          },
          { taskId: 'web', title: 'WEB v2', documentId: 'test-plan', reason: 'content-baseline' },
        ],
      },
    ]);
    expect(refusal.message).toContain(
      `${TEST_PLAN_LABEL}: not yet for Task cli "CLI v2" (a "test-plan" document: no-document), Task ops "OPS v2" (document "test-plan": sections-missing), Task web "WEB v2" (document "test-plan": content-baseline).`,
    );
    expect(refusal.message).toContain(
      `For a draft the step produced, add its "test-plan" document (\`specs documents add ${SPEC} --task <task-id> --type test-plan --path <path> --content-file <file>\`) or write the one it has (\`specs documents save ${SPEC} <document-id> --task <task-id> --expected-revision <revision> --content-file <file>\`), or accept its initial content as it is (\`specs documents accept-initial ${SPEC} <document-id> --task <task-id> --expected-revision <revision>\`); the revision is the document's in \`specs documents list ${SPEC} --task <task-id>\`. The document needs the "Verification" section and more than its initial content.`,
    );
    // The agent planner's advice names the document, not the Task scope.
    expect(refusal.message).toContain(
      `A Task that only your \`--tasks-file\` creates has no "test-plan" document: create the draft first (\`tasks create ${SPEC} ...\`), add the document, then list it.`,
    );
    expect(refusal.message).not.toContain('task.md');
    expect(refusal.message).not.toContain('with its scope');
    expect(await stateOf(dependencies)).toEqual(before);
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

describe('a drafts gate judged again after the proposal', () => {
  const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
  const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
  const REQUEST = '5d4fae96-ae87-4a99-9b7c-5fbec16dc005';
  const planner: AgentActor = {
    class: 'agent',
    details: { archetype: 'task-planner', provider: 'claude', sessionId: 'session-p' },
  };
  const turn = {
    attemptId: ATTEMPT_ID,
    invocationId: INVOCATION,
    actor: planner,
    subject: specification,
    step: 'breakdown',
    attempt: 1,
  };
  const finalizeInput = {
    attemptId: ATTEMPT_ID,
    intent: { operationId: INVOCATION, ownerId: 'session-p', binding: 'c'.repeat(64) },
    receipt: { invocationId: INVOCATION, process: 'stopped', outcome: 'completed' },
  } as const;

  /** The planner drafted `api` with its scope written and proposed it: the gate held then. */
  async function proposedWithWrittenScope(definitions: ExecutionCatalogue) {
    const fixture = memoryAgentDependencies(definitions, ATTEMPT_ID);
    const { dependencies, workflow, claims } = fixture;
    for (let index = 0; index < 3; index += 1) {
      await work(workflow, specification);
    }

    claims.set(INVOCATION, { phase: 'dispatched' });
    await startAgentAttempt(dependencies, {
      subject: specification,
      archetype: 'feature',
      actor: planner,
      expected: { step: 'breakdown' },
      workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
      turn: { invocationId: INVOCATION, turnId: 'turn-1' },
    });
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
    await proposeAgentFinish(dependencies, { turn, input: { tasks: [proposal('api')] } });
    fixture.state.claimDispatched = false;

    return fixture;
  }

  /** The draft's task.md is back at its initial content (the gate reads it as `baseline`). */
  const backAtInitialContent = (fixture: Awaited<ReturnType<typeof proposedWithWrittenScope>>) => {
    gateDocument(fixture.workflow, 'api', false);
  };

  it('refuses the proposal at finalize when a draft is back at its initial content, applying nothing', async () => {
    const fixture = await proposedWithWrittenScope(catalogue);
    backAtInitialContent(fixture);
    const before = await stateOf(fixture.workflow);

    expect(await finalizeAgentAttempt(fixture.dependencies, finalizeInput)).toMatchObject({
      kind: 'refused',
      of: 'proposal',
      refusal: { code: 'WORKFLOW_GATE_UNSATISFIED' },
    });
    expect(fixture.journal.journals.get(ATTEMPT_ID)).toMatchObject({
      proposal: { state: 'refused', refusal: { code: 'WORKFLOW_GATE_UNSATISFIED' } },
    });
    // No transition, no Task change: the draft keeps its first definition (title `API`).
    expect(await stateOf(fixture.workflow)).toEqual(before);
    expect(await positionOf(fixture.workflow, specification)).toMatchObject({
      state: 'active',
      step: 'breakdown',
      attempt: 1,
    });
  });

  it("refuses the owner's Confirm of a held result whose draft is back at its initial content, applying nothing", async () => {
    const fixture = await proposedWithWrittenScope(heldCatalogue);
    expect(await finalizeAgentAttempt(fixture.dependencies, finalizeInput)).toMatchObject({
      kind: 'awaiting-confirmation',
    });
    const projection = await inspectActions(fixture.workflow, specification);
    if (projection.position.kind !== 'awaiting-confirmation') {
      throw new Error(`Nothing awaits a confirmation (${projection.position.kind}).`);
    }

    const confirm = {
      subject: specification,
      step: 'breakdown',
      attempt: 1,
      actor: owner,
      requestId: REQUEST,
      confirmsDigest: projection.position.confirmsDigest,
    };
    backAtInitialContent(fixture);
    const before = await stateOf(fixture.workflow);

    await expect(confirmAgentResult(fixture.dependencies, confirm)).rejects.toMatchObject({
      code: 'WORKFLOW_GATE_UNSATISFIED',
      gates: [{ drafts: [{ taskId: 'api', title: 'API v2', reason: 'content-baseline' }] }],
    });
    expect(await stateOf(fixture.workflow)).toEqual(before);
    expect(await positionOf(fixture.workflow, specification)).toMatchObject({
      state: 'awaiting-confirmation',
      step: 'breakdown',
    });
    expect(fixture.state.ownerPostActions).toEqual([]);
  });
});
