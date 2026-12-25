import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { loadDefinitions } from '../../specs/definitions/loader';
import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { locateSeedDirectory } from '../../definitions/seed';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { withoutWorkflowGates } from '../../definitions/testing-gates';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import { createRecordingMemoryWorkflowStore } from '../state/memory-store.test-support';
import { withoutDefinition } from '../state/run-files.test-support';
import type { WorkflowStore } from '../state/store';
import type { OwnerActor, WorkflowActor, WorkflowSubject } from '../state/model';
import { finishStep, type FinishStepInput } from './finish';
import { inspectExecution } from './inspect';
import type { ExecutionHolds, WorkflowDependencies } from './loaded-execution';
import { startSpecificationExecution, startTaskExecution } from './start';
import type { GateDocument, GateScopeRef } from '../gates/evaluate';
import type { DocumentTextRef, TaskReferences } from './task-references';

/**
 * The execution catalogue of the shipped seed definitions, without the Breakdown's drafts gate
 * ({@link seedDefinitionFiles}).
 */
export async function seedExecutionCatalogue(): Promise<ExecutionCatalogue> {
  return resolveExecutionCatalogue(
    await loadDefinitions(
      new MemoryDefinitionSource(await seedDefinitionFiles()),
      createDefaultDefinitionRegistry(),
    ),
  );
}

/** The catalogue with an agent role that lists `provider` without a model, as a project's own may. */
export function withoutModel(
  catalogue: ExecutionCatalogue,
  archetypeId: string,
  provider: string,
): ExecutionCatalogue {
  return {
    ...catalogue,
    archetype: (id) => {
      const archetype = catalogue.archetype(id);

      return archetype && id === archetypeId
        ? {
            ...archetype,
            providers: archetype.providers.map((entry) =>
              entry.provider === provider ? { provider } : entry,
            ),
          }
        : archetype;
    },
  };
}

/**
 * The archetype {@link restrictTaskTypes} restricts, and the one task type it still allows. No
 * shipped Specification archetype restricts its task types, so a test of the task-type policy
 * restricts one itself instead of depending on what a shipped archetype allows.
 */
export const RESTRICTED_ARCHETYPE = 'architecture';
const RESTRICTED_ARCHETYPE_TASK_TYPE = 'implementation';

/** The catalogue with {@link RESTRICTED_ARCHETYPE} allowing only `implementation` Tasks. */
export function restrictTaskTypes(catalogue: ExecutionCatalogue): ExecutionCatalogue {
  return {
    ...catalogue,
    specificationExecution: (archetypeId) => {
      const execution = catalogue.specificationExecution(archetypeId);

      return execution && archetypeId === RESTRICTED_ARCHETYPE
        ? { ...execution, taskTypes: [RESTRICTED_ARCHETYPE_TASK_TYPE] }
        : execution;
    },
  };
}

/**
 * Every shipped seed file by its path relative to the definitions folder, to copy and edit, without
 * the gates of the Specification workflow (drafts #361, notes #374), which their own tests cover.
 */
export async function seedDefinitionFiles(): Promise<Record<string, string>> {
  const files = await shippedSeedDefinitionFiles();
  files[SEED_BREAKDOWN_WORKFLOW] = withoutWorkflowGates(
    files[SEED_BREAKDOWN_WORKFLOW] ?? '',
    SEED_GATE_IDS,
  );

  return files;
}

/**
 * The ids of the shipped Specification workflow's gates that {@link seedDefinitionFiles} leaves out:
 * the Breakdown's drafts gate (#361) and the `notes` gates of the Breakdown and Acceptance (#374).
 */
export const SEED_GATE_IDS = ['draft-scopes', 'specification-notes', 'all-notes'] as const;

/** The seed's Specification workflow and its Breakdown's drafts gate (#361), as shipped. */
export const SEED_BREAKDOWN_WORKFLOW = 'workflow/specification-standard.yaml';
export const SEED_DRAFTS_GATE = [
  '    exitGates:',
  '      - id: draft-scopes',
  "        label: Each draft Task's task.md is written, or its initial content accepted",
  '        type: document',
  '        documentType: task',
  '        scope: drafts',
  '        content: non-baseline',
  '',
].join('\n');

/** The shipped seed definition files, as they are (`path` relative to the seed directory). */
export async function shippedSeedDefinitionFiles(): Promise<Record<string, string>> {
  const directory = await locateSeedDirectory();
  const files: Record<string, string> = {};
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files[path.slice(directory.length + 1).replaceAll('\\', '/')] = await readFile(path, 'utf8');
    }
  }

  return files;
}

/** A typed document a gate can find: in the Specification (`taskId` absent) or a Task. */
export interface FakeGateDocument extends GateDocument {
  readonly taskId?: string;
  readonly type: string;
}

/**
 * {@link TaskReferences} over sets a test fills: what exists in the Specification, the project
 * documentation and the checkout. The archetype is `feature` unless a test changes it.
 */
export function fakeReferences(): TaskReferences & {
  archetypeId: string;
  readonly specificationDocuments: Set<string>;
  readonly projectDocuments: Set<string>;
  readonly paths: Set<string>;
  readonly pendingDocuments: Set<string>;
  /** The document files of each Task by id (`taskDocumentRevisions`); none by default. */
  readonly taskDocuments: Map<string, { path: string; revision: string | null }[]>;
  /** Document texts for section references: `<kind>:<id>`, or `task:<taskId>/<path>`. */
  readonly documentTexts: Map<string, string>;
  /** The typed documents gates read, in registry order; `gateReads` counts the reads. */
  readonly gateDocuments: FakeGateDocument[];
  gateReads: number;
} {
  const references = {
    archetypeId: 'feature',
    specificationDocuments: new Set(['overview', 'requirements']),
    projectDocuments: new Set(['architecture.workflow.workflow-kernel']),
    paths: new Set(['packages/specflow-engine/src', 'packages/**/*.ts']),
    pendingDocuments: new Set<string>(),
    taskDocuments: new Map<string, { path: string; revision: string | null }[]>(),
    documentTexts: new Map<string, string>(),
    gateDocuments: [] as FakeGateDocument[],
    gateReads: 0,
    documentsOfType: (scope: GateScopeRef, type: string) => {
      references.gateReads += 1;

      return Promise.resolve(
        references.gateDocuments
          .filter(
            (document) =>
              document.type === type &&
              document.taskId === (scope.kind === 'task' ? scope.taskId : undefined),
          )
          .map(({ taskId: _taskId, type: _type, ...document }) => document),
      );
    },
    archetype: () => Promise.resolve(references.archetypeId),
    specificationDocument: (_specId: string, id: string) =>
      Promise.resolve(references.specificationDocuments.has(id)),
    projectDocument: (_specId: string, id: string) =>
      Promise.resolve(references.projectDocuments.has(id)),
    path: (_specId: string, path: string) => Promise.resolve(references.paths.has(path)),
    documentText: (_specId: string, document: DocumentTextRef) =>
      Promise.resolve(
        references.documentTexts.get(
          document.kind === 'task-document'
            ? `task:${document.taskId}/${document.path}`
            : `${document.kind}:${document.id}`,
        ),
      ),
    pendingDocumentChange: (_specId: string, taskId: string) =>
      Promise.resolve(references.pendingDocuments.has(taskId)),
    pendingDocumentChanges: () => Promise.resolve(new Set(references.pendingDocuments)),
    taskDocumentRevisions: (_specId: string, taskId: string) =>
      Promise.resolve([...(references.taskDocuments.get(taskId) ?? [])]),
  };

  return references;
}

/** {@link ExecutionHolds} a test sets: none by default. */
export function fakeHolds(): ExecutionHolds & {
  pendingChange: boolean;
  inProgress: boolean;
} {
  const holds = {
    pendingChange: false,
    inProgress: false,
    pendingExecutionChange: () => Promise.resolve(holds.pendingChange),
    operationInProgress: () => Promise.resolve(holds.inProgress),
    closeInProgress: () => Promise.resolve(false),
  };

  return holds;
}

/** Dependencies over an in-memory store with a clock that advances one second per reading. */
export function memoryDependencies(catalogue: ExecutionCatalogue): WorkflowDependencies & {
  readonly store: ReturnType<typeof createRecordingMemoryWorkflowStore>;
  readonly references: ReturnType<typeof fakeReferences>;
  readonly holds: ReturnType<typeof fakeHolds>;
} {
  let tick = Date.parse('2026-11-05T10:00:00.000Z');
  let queue = Promise.resolve();

  return {
    store: createRecordingMemoryWorkflowStore(),
    catalogue,
    references: fakeReferences(),
    holds: fakeHolds(),
    now: () => new Date((tick += 1000)),
    serialize: <T>(operation: () => Promise<T>) => {
      const result = queue.then(operation);
      queue = result.then(
        () => undefined,
        () => undefined,
      );

      return result;
    },
  };
}

/**
 * The store as it reads runs started before runs carried their definition: none has one, so each is
 * read with the loaded definitions. Changes go to `store`.
 */
export function withoutRunDefinitions<Store extends WorkflowStore>(store: Store): Store {
  return {
    ...store,
    read: async (specId: string) => {
      const snapshot = await store.read(specId);
      const { specification } = snapshot;

      return {
        ...snapshot,
        ...(specification
          ? { specification: { ...specification, value: withoutDefinition(specification.value) } }
          : {}),
        runs: snapshot.runs.map((entry) => ({ ...entry, value: withoutDefinition(entry.value) })),
      };
    },
  };
}

export const agent = (provider: string, sessionId: string, model?: string): WorkflowActor => ({
  class: 'agent',
  details: { provider, sessionId, ...(model !== undefined ? { model } : {}) },
});

export const owner: OwnerActor = { class: 'human', details: { actorId: 'owner', trust: 'local' } };

/** The agent Session that works on the Specification in most tests. */
export const claude = agent('claude', 'session-a', 'claude-opus-5-5');

/** A valid Specification id, so the same helpers also run against the filesystem store. */
export const SPEC = '0b9d2f9e-4f1c-4a8e-9d55-5f2b6c1a7e10';
export const specification: WorkflowSubject = { kind: 'specification', specId: SPEC };
export const task = (taskId: string): WorkflowSubject => ({ kind: 'task', specId: SPEC, taskId });

export type Dependencies = ReturnType<typeof memoryDependencies>;

/** Start the Specification's next step (creating its run from the `feature` archetype). */
export function startSpecification(
  dependencies: WorkflowDependencies,
  actor: WorkflowActor = claude,
) {
  return startSpecificationExecution(dependencies, {
    specId: SPEC,
    archetype: 'feature',
    actor,
  });
}

export async function positionOf(dependencies: WorkflowDependencies, subject: WorkflowSubject) {
  const inspection = await inspectExecution(dependencies, SPEC);
  const run =
    subject.kind === 'specification'
      ? inspection.specification?.record.run
      : inspection.tasks.find((entry) => entry.record.taskId === subject.taskId)?.record.run;

  return run?.position;
}

/** Start and finish the subject's next step in one go (what one agent turn does). */
export async function work(
  dependencies: WorkflowDependencies,
  subject: WorkflowSubject,
  input: FinishStepInput['input'] = {},
  actor: WorkflowActor = claude,
) {
  const started =
    subject.kind === 'specification'
      ? await startSpecification(dependencies, actor)
      : await startTaskExecution(dependencies, { specId: SPEC, taskId: subject.taskId, actor });
  if (started.kind === 'terminal') {
    throw new Error('Nothing to start.');
  }

  return finishStep(dependencies, {
    subject,
    step: started.context.step.id,
    attempt: started.context.attempt,
    input,
    actor,
  });
}

/** The two Tasks of {@link specificationWithTasks}: `api`, then `screen` depending on it. */
export const TWO_TASKS = [
  { id: 'api', title: 'API', type: 'implementation' },
  { id: 'screen', title: 'Screen', type: 'ui-implementation', dependsOn: ['api'] },
] as const;

/**
 * Runs the Specification up to the wait step: the breakdown drafts {@link TWO_TASKS} and the
 * review's pass (the owner's: an approval is an owner decision) approves them. Returns the finish
 * of the review.
 */
export async function specificationWithTasks(dependencies: WorkflowDependencies) {
  await runToBreakdown(dependencies);
  await finishStep(dependencies, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: { tasks: TWO_TASKS },
    actor: claude,
  });

  return work(dependencies, specification, { result: 'pass' }, owner);
}

/** Runs the Specification until `breakdown` is active (worked by {@link claude}). */
export async function runToBreakdown(dependencies: WorkflowDependencies) {
  for (let index = 0; index < 3; index += 1) {
    await work(dependencies, specification);
  }

  const started = await startSpecification(dependencies);
  if (started.kind === 'terminal') {
    throw new Error('Unexpected end.');
  }

  return started.context;
}
