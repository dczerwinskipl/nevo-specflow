// A run carries its workflow (ADR 0041); what the workflow names by id is read from the loaded
// definitions. These tests change or delete each referenced definition during a run and finish it:
// no reference changes the steps, transitions, results or completion conditions of the run.
import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import type { AgentArchetype } from '../definitions/model';
import type { AgentActor } from '../state/model';
import { inspectActions } from './actions';
import { finishStep } from './finish';
import {
  claude,
  memoryDependencies,
  owner,
  positionOf,
  runToBreakdown,
  seedDefinitionFiles,
  SPEC,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  work,
  type Dependencies,
} from './operations.test-support';
import { startTaskExecution } from './start';
import { setTaskStatus } from './task-status';

const PURPOSE = "    purpose: The Task's change works and stays within its scope.\n";
const GATE = [
  'id: noted',
  'type: document',
  'label: The change is described',
  'documentType: note',
];
const PATHS = {
  documentType: 'document-type/note.yaml',
  taskType: 'task-type/implementation.yaml',
  taskWorkflow: 'workflow/task-standard.yaml',
};

/** The loaded definitions after `edit` of their files. */
async function catalogueOf(edit: (files: Record<string, string>) => void = () => undefined) {
  const files = await seedDefinitionFiles();
  const workflow = files[PATHS.taskWorkflow] ?? '';
  expect(workflow).toContain(PURPOSE);
  // `implement` needs a note of the Task, and tells its agent something.
  files[PATHS.taskWorkflow] = workflow.replace(
    PURPOSE,
    `${PURPOSE}    instructions: Keep the change small.\n    exitGates: [{ ${GATE.join(', ')} }]\n`,
  );
  for (const path of Object.values(PATHS)) {
    expect(files).toHaveProperty([path]);
  }

  edit(files);

  return resolveExecutionCatalogue(
    await loadDefinitions(new MemoryDefinitionSource(files), createDefaultDefinitionRegistry()),
  );
}

let catalogue: ExecutionCatalogue;
let withoutDocumentType: ExecutionCatalogue;
let withoutTaskType: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await catalogueOf();
  withoutDocumentType = await catalogueOf((files) => {
    delete files[PATHS.documentType];
  });
  withoutTaskType = await catalogueOf((files) => {
    delete files[PATHS.taskType];
  });
  // The deletions reach what refers to the deleted definition.
  expect(withoutDocumentType.workflow('task-standard')).toBeUndefined();
  expect(withoutTaskType.taskType('implementation')).toBeUndefined();
});

const reloaded = (dependencies: Dependencies, next: ExecutionCatalogue): Dependencies => ({
  ...dependencies,
  catalogue: next,
});
const note = { taskId: 'api', type: 'note', id: 'note', present: true, text: '# Note\n' } as const;

/** A Specification waiting for its Tasks, the Task `api` in the middle of its first step. */
async function implementing(): Promise<Dependencies> {
  const dependencies = memoryDependencies(catalogue);
  await specificationWithTasks(dependencies);
  await setTaskStatus(dependencies, {
    specId: SPEC,
    taskId: 'screen',
    status: 'cancelled',
    actor: owner,
  });
  await startTaskExecution(dependencies, { specId: SPEC, taskId: 'api', actor: claude });

  return dependencies;
}

const finishImplement = (dependencies: Dependencies) =>
  finishStep(dependencies, {
    subject: task('api'),
    step: 'implement',
    attempt: 1,
    input: {},
    actor: claude,
  });

/** Finishes the Task and the Specification from {@link implementing} on their own steps. */
async function finishAll(dependencies: Dependencies) {
  await finishImplement(dependencies);
  expect(await positionOf(dependencies, task('api'))).toEqual({ state: 'ready', step: 'review' });
  await work(dependencies, task('api'), { result: 'pass' }, owner);
  expect(await positionOf(dependencies, task('api'))).toMatchObject({ outcome: 'completed' });
  await work(dependencies, specification, {}, owner);
  expect(await positionOf(dependencies, specification)).toMatchObject({ outcome: 'completed' });
}

const nothing: ExecutionCatalogue = {
  workflow: () => undefined,
  archetype: () => undefined,
  taskType: () => undefined,
  taskTypes: () => [],
  specificationExecution: () => undefined,
};

describe('a started run whose referenced definitions change', () => {
  it.each([
    ['agent archetypes', () => ({ ...catalogue, archetype: () => undefined })],
    ['task types', () => withoutTaskType],
    ['Specification archetypes', () => ({ ...catalogue, specificationExecution: () => undefined })],
    ['document types', () => withoutDocumentType],
    ['definitions of every kind', () => nothing],
  ] as const)('is finished on its own steps without the %s', async (_name, next) => {
    const before = await implementing();
    before.references.gateDocuments.push(note);

    await finishAll(reloaded(before, next()));
  });

  it('keeps the instructions of its step, and takes those of the archetype and the Task type as they are now', async () => {
    const before = await implementing();
    const { context } = await startTaskExecution(
      reloaded(before, {
        ...catalogue,
        archetype: (id) => {
          const found = catalogue.archetype(id);

          return found && { ...found, instructions: 'Work in another way.' };
        },
        taskType: (id) => {
          const found = catalogue.taskType(id);

          return found && { ...found, instructions: 'Read the changed notes.' };
        },
        workflow: () => undefined,
      }),
      { specId: SPEC, taskId: 'api', actor: claude },
    ).then((result) => (result.kind === 'terminal' ? expect.unreachable() : result));

    const text = JSON.stringify(context);
    expect(text).toContain('Keep the change small.');
    expect(text).toContain('Work in another way.');
    expect(text).toContain('Read the changed notes.');
  });

  it('is still worked by a person, and names the archetype an agent would need', async () => {
    const before = await implementing();
    before.references.gateDocuments.push(note);
    await finishImplement(before);
    const after = reloaded(before, { ...catalogue, archetype: () => undefined });

    const { position } = await inspectActions(after, task('api'));
    expect(position).toMatchObject({
      kind: 'ready',
      next: {
        step: { id: 'review' },
        human: true,
        agent: { kind: 'unavailable', reason: 'archetype-missing' },
      },
    });
  });

  it('refuses new Tasks of a type that is gone, by name, and leaves the step open', async () => {
    const before = memoryDependencies(catalogue);
    await runToBreakdown(before);
    const after = reloaded(before, withoutTaskType);
    const breakdown = (type: string) =>
      finishStep(after, {
        subject: specification,
        step: 'breakdown',
        attempt: 1,
        input: { tasks: [{ id: 'api', title: 'API', type }] },
        actor: claude,
      });

    await expect(breakdown('implementation')).rejects.toMatchObject({
      message: expect.stringContaining('"implementation"') as string,
    });
    expect(await positionOf(after, specification)).toMatchObject({
      state: 'active',
      step: 'breakdown',
    });
  });
});

describe('a document gate of a started run whose document type was deleted', () => {
  it('stays unmet, names the type and how to add the document, and passes once it is added', async () => {
    const before = await implementing();
    const after = reloaded(before, withoutDocumentType);

    await expect(finishImplement(after)).rejects.toMatchObject({
      code: 'WORKFLOW_GATE_UNSATISFIED',
      message: `The step "Implement" cannot finish yet: The change is described (no-document): no document of the type "note" is registered; add it (\`specs documents add ${SPEC} --task api --type note --path <path> --content-file <file>\`), or hand an artifact over with the finish (\`--artifact <id>@<version>=<path>:note\`).`,
    });
    expect(await positionOf(after, task('api'))).toMatchObject({
      state: 'active',
      step: 'implement',
    });
    const { position } = await inspectActions(after, task('api'));
    expect(position.kind === 'active' && position.exits[0]?.gates).toMatchObject([
      { id: 'noted', documentType: 'note', status: 'unsatisfied', reason: 'no-document' },
    ]);

    before.references.gateDocuments.push(note);
    await finishAll(after);
  });
});

describe('a changed session policy', () => {
  const agentIn = (sessionId: string, archetype = 'spec-writer'): AgentActor => ({
    class: 'agent',
    details: { archetype, provider: 'claude', sessionId },
  });
  const withPolicy = (
    sessionPolicy: AgentArchetype['sessionPolicy'],
    workflow: ExecutionCatalogue['workflow'] = (id) => catalogue.workflow(id),
  ): ExecutionCatalogue => ({
    ...catalogue,
    workflow,
    archetype: (id) => {
      const found = catalogue.archetype(id);
      if (!found) {
        return undefined;
      }

      const { sessionPolicy: _policy, ...rest } = found;

      return { ...rest, ...(sessionPolicy !== undefined ? { sessionPolicy } : {}) };
    },
  });

  /** What the next step offers, and where finishing it leads, after `next` was loaded. */
  async function outcomeWith(
    next: ExecutionCatalogue,
    earlier = agentIn('session-a'),
    started = catalogue,
  ) {
    const before = memoryDependencies(started);
    // `requirements` and `specification` share a session group.
    await work(before, specification, {}, earlier);
    const after = reloaded(before, next);
    const ready = (await inspectActions(after, specification)).position;
    if (
      ready.kind !== 'ready' ||
      ready.next.agent.kind !== 'available' ||
      !ready.next.agent.session
    ) {
      return expect.unreachable('An agent can start the step.');
    }

    const { session } = ready.next.agent;
    await startSpecification(after);
    const { actions } = await inspectActions(after, specification);
    await finishStep(after, {
      subject: specification,
      step: 'specification',
      attempt: 1,
      input: {},
      actor: claude,
    });

    return {
      session: {
        preferred: session.preferred,
        offered: session.reuse.map(({ sessionId, available }) => ({ sessionId, available })),
      },
      process: {
        step: ready.next.step.id,
        transitions: actions.finish?.transitions,
        position: await positionOf(after, specification),
      },
    };
  }

  it('changes only which Sessions the next attempt may work in', async () => {
    const any = await outcomeWith(withPolicy(undefined));
    const fresh = await outcomeWith(withPolicy('fresh'));

    expect(any.session.offered).toEqual([{ sessionId: 'session-a', available: true }]);
    expect(fresh.session.offered).toEqual([]);
    expect(any.process).toMatchObject({
      step: 'specification',
      position: { state: 'ready', step: 'solution' },
    });
    expect(fresh.process).toEqual(any.process);
  });

  it('applies to the session group the run started with, not to the loaded workflow’s', async () => {
    const ungrouped = withPolicy(undefined, (id) => {
      const loaded = catalogue.workflow(id);

      return (
        loaded && {
          ...loaded,
          steps: loaded.steps.map((step) => {
            if (step.kind !== 'work') {
              return step;
            }

            const { sessionGroup: _group, ...annotations } = step.annotations;

            return { ...step, annotations };
          }),
        }
      );
    });
    // Another archetype worked in the Session, so only the group makes it the next step's.
    const earlier = agentIn('session-a', 'solution-designer');

    const { session } = await outcomeWith(ungrouped, earlier);

    expect(session.preferred).toEqual({ kind: 'reuse', sessionId: 'session-a' });
    // The same step without a group in the copy starts in a new Session.
    const grouped = await outcomeWith(withPolicy(undefined), earlier, ungrouped);
    expect(grouped.session.preferred).toEqual({ kind: 'fresh' });
  });
});
