import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  WorkflowDefinitionFileSchema,
  type WorkflowDefinitionFile,
} from '@nevo/specflow-contracts/documents';
import { decide, definitionRevision, type WorkflowPin } from '@nevo/workflow';
import { Value } from 'typebox/value';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';

import { parseWorkflowFile } from '../definitions/kinds';
import type { WorkflowDefinition } from '../definitions/model';
import {
  createFilesystemWorkflowStore,
  createFilesystemWorkflowStoreForTest,
} from './filesystem-store';
import { newWorkflowRun, type WorkflowRun } from './model';
import {
  entryPath,
  withoutDefinition,
  workflowPath,
  writeRunFiles,
} from './run-files.test-support';
import { runProfileFileName, runProfileOf } from './run-profile';
import { parseRunWorkflow, serializeRunWorkflow } from './run-workflow';
import { creating, manifest, record, runRecord, SPEC } from './store-contract.test-support';

const fixture = (name: string) =>
  readFile(join(import.meta.dirname, '../../../test/fixtures/run-workflow', name), 'utf8');

const corrupt = (message: string) =>
  expect.objectContaining({
    code: 'WORKFLOW_STATE_CORRUPT',
    message: expect.stringContaining(message) as string,
  }) as Error;
const newer = corrupt('was written by a newer SpecFlow version. Update SpecFlow');

/**
 * The copies projects hold: files an earlier SpecFlow stored, with the revisions its runs are pinned
 * to. Never regenerate them for a changed compiler: that is the case they stand for.
 */
const STORED = [
  {
    name: 'specification',
    pin: {
      id: 'fixture-specification',
      version: 3,
      revision: '24e7e36d005e1e16bb4206748babd9e8bf7df5bc2f3b152bb5572492e529a377',
    },
    results: ['planned', 'approved', undefined, undefined],
  },
  {
    name: 'task',
    pin: {
      id: 'fixture-task',
      version: 1,
      revision: '57ebe4997743dff2270a5c66f7b16dbc46a84861543c2c1a80160c49a81768d6',
    },
    results: ['built', 'pass'],
  },
] as const;

/** Every field of a transition; the Engine's own rules allow some of them only in one kind of step. */
const TRANSITIONS = [
  {
    id: 'returned',
    result: 'returned',
    label: 'Return it',
    to: { step: 'work' },
    continuation: 'auto',
    feedback: 'required',
    verdict: 'returns',
    effects: ['approve-draft-tasks'],
    confirmation: 'owner',
    escalate: true,
    work: { delegated: ['commit', 'set-aside', 'discard'] },
    on: 'task-escalated',
  },
  { id: 'done', to: { terminal: 'completed' } },
];
const DOCUMENT_GATE = {
  id: 'plan-exists',
  label: 'Plan exists',
  type: 'document',
  documentType: 'plan',
  scope: 'specification',
  content: 'non-baseline',
  requiredSections: ['Scope'],
};
const NOTES_GATE = {
  id: 'no-notes',
  label: 'No open notes',
  type: 'notes',
  scope: 'all',
};

/** Declares every field of a workflow file. No project could load it: some exclude each other. */
const EVERY_FIELD = {
  kind: 'workflow',
  schemaVersion: 1,
  id: 'every-field',
  version: 1,
  title: 'Every field',
  description: 'Every field of a workflow file.',
  subject: 'specification',
  entryStep: 'work',
  steps: [
    {
      id: 'work',
      title: 'Work',
      purpose: 'Do it.',
      instructions: 'Do it well.',
      transitions: TRANSITIONS,
      kind: 'work',
      executors: ['agent', 'human'],
      archetype: 'worker',
      interaction: 'interactive',
      produces: 'tasks',
      sessionGroup: 'working',
      taskScope: 'edit',
      entryGates: [DOCUMENT_GATE, NOTES_GATE],
      exitGates: [
        { ...DOCUMENT_GATE, when: ['returned'] },
        { ...NOTES_GATE, when: ['returned'] },
      ],
    },
    {
      id: 'wait',
      title: 'Wait',
      purpose: 'Wait for the Tasks.',
      instructions: 'Nothing to do.',
      transitions: TRANSITIONS,
      kind: 'wait-for-tasks',
    },
  ],
  returns: [
    { step: 'work', label: 'Back', feedback: 'optional', effects: ['approve-draft-tasks'] },
  ],
  findingSignals: {
    addressedRounds: 2,
    samePlaceRounds: 3,
    roundsWithoutProgress: 4,
    returnsToOwner: 5,
  },
  openNotesAtCompletion: 'allow',
};

/** Fields of the file that are not compiled, so no run stores them. */
const NOT_COMPILED = [
  // Binds the file to its JSON Schema in an editor.
  '(workflow).$schema',
];

interface JsonSchema {
  readonly const?: unknown;
  readonly anyOf?: readonly JsonSchema[];
  readonly items?: JsonSchema;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
}

/** An object's path with its `kind` or `type`, which tells the variants of a step or a gate apart. */
const variantPath = (path: string, variant: unknown) =>
  typeof variant === 'string' ? `${path}(${variant})` : path;

/** The path of every property `schema` knows, in every variant. */
function declaredFields(schema: JsonSchema, path = ''): string[] {
  const { anyOf = [], items, properties = {} } = schema;
  const own = variantPath(path, properties.kind?.const ?? properties.type?.const);

  return [
    ...anyOf.flatMap((variant) => declaredFields(variant, path)),
    ...(items !== undefined ? declaredFields(items, `${path}[]`) : []),
    ...Object.entries(properties).flatMap(([name, property]) => [
      `${own}.${name}`,
      ...declaredFields(property, `${own}.${name}`),
    ]),
  ];
}

/** The path of every property `value` has, as {@link declaredFields} names them. */
function usedFields(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => usedFields(item, `${path}[]`));
  }

  if (typeof value !== 'object' || value === null) {
    return [];
  }

  const { kind, type } = value as { kind?: unknown; type?: unknown };
  const own = variantPath(path, kind ?? type);

  return Object.entries(value).flatMap(([name, property]) => [
    `${own}.${name}`,
    ...usedFields(property, `${own}.${name}`),
  ]);
}

/** Takes a run of `definition` through `results`, one per step (a wait step: its Tasks finished). */
function drive(definition: WorkflowDefinition, results: readonly (string | undefined)[]) {
  const at = '2026-12-24T10:00:00.000Z';
  const actor = {
    class: 'human',
    details: { actorId: 'owner', trust: 'local' },
  } as const;
  let run: WorkflowRun = newWorkflowRun(definition);
  for (const result of results) {
    if (run.position.state !== 'active') {
      run = decide(definition, run, { kind: 'start', at, actor }).nextRun;
    }

    const { position } = run;
    if (position.state !== 'active') {
      throw new Error('No step is active.');
    }

    const { step, attempt } = position;
    const wait = definition.steps.find((entry) => entry.id === step)?.kind === 'wait';
    run = decide(
      definition,
      run,
      wait
        ? { kind: 'event', at, name: 'tasks-finished' }
        : {
            kind: 'finish',
            at,
            actor,
            step,
            attempt,
            ...(result !== undefined ? { result } : {}),
          },
    ).nextRun;
  }

  return run.position;
}

describe('the stored definition of a run', () => {
  it.each(STORED)(
    'reads a stored $name of version 1 and drives a run to the end',
    async (stored) => {
      const definition = parseRunWorkflow(
        await fixture(`${stored.name}.v1.yaml`),
        stored.pin,
        'workflow.yaml',
      );

      expect(drive(definition, stored.results)).toEqual({
        state: 'terminal',
        outcome: 'completed',
      });
    },
  );

  it.each(STORED)('compiles the $name file to the revision runs are pinned to', async (stored) => {
    // Runs started before they carried their definition depend on it.
    const file = parse(await fixture(`${stored.name}.yaml`)) as WorkflowDefinitionFile;

    expect(definitionRevision(parseWorkflowFile(file))).toBe(stored.pin.revision);
  });

  // A new field of the workflow file fails here until the sample declares it, and then until the
  // stored schema knows it: without that, no run of a workflow that uses it could start.
  it('stores every field a workflow file can declare', () => {
    const declared = declaredFields(WorkflowDefinitionFileSchema as JsonSchema);
    const used = new Set(usedFields(EVERY_FIELD));
    expect(Value.Check(WorkflowDefinitionFileSchema, EVERY_FIELD)).toBe(true);
    expect([...new Set(declared)].filter((field) => !used.has(field))).toEqual(NOT_COMPILED);

    const definition = parseWorkflowFile(EVERY_FIELD as unknown as WorkflowDefinitionFile);
    const pinned = newWorkflowRun(definition).workflow;
    expect(
      parseRunWorkflow(serializeRunWorkflow(definition, pinned), pinned, 'workflow.yaml'),
    ).toEqual(definition);
  });

  it('stores that a workflow lets its run complete with open notes', async () => {
    const file = parse(await fixture('specification.yaml')) as WorkflowDefinitionFile;
    const definition = parseWorkflowFile({ ...file, openNotesAtCompletion: 'allow' });
    const pinned = { ...newWorkflowRun(definition).workflow };

    expect(
      parseRunWorkflow(serializeRunWorkflow(definition, pinned), pinned, 'workflow.yaml'),
    ).toEqual(definition);
    expect(definition.annotations.openNotesAtCompletion).toBe('allow');
  });

  const [{ pin }] = STORED;
  const edited = async (edit: (file: { version: number; definition: object }) => object) =>
    stringify(edit(parse(await fixture('specification.v1.yaml')) as never));
  const read =
    (text: string, pinned: WorkflowPin = pin) =>
    () =>
      parseRunWorkflow(text, pinned, 'x/workflow.yaml');

  it('refuses content that is not the pinned definition, and names the file', async () => {
    const changed = await edited(({ definition, ...file }) => ({
      ...file,
      definition: { ...definition, title: 'Edited' },
    }));

    expect(read(changed)).toThrow(corrupt('stored in "x/workflow.yaml" is not the one'));
    expect(read('version: 1\n')).toThrow(corrupt('is not valid'));
    expect(read('version: [')).toThrow(corrupt('is not valid'));
  });

  it('refuses a newer version, and a field it does not know, as data of a newer SpecFlow', async () => {
    expect(read(await edited((file) => ({ ...file, version: 2 })))).toThrow(newer);

    const definition = {
      ...(parse(await fixture('specification.v1.yaml')) as { definition: WorkflowDefinition })
        .definition,
      deadline: 'tomorrow',
    };
    const pinned = { ...pin, revision: definitionRevision(definition) };
    expect(read(stringify({ version: 1, definition }), pinned)).toThrow(newer);
    // Never written either: the copy would not be read back.
    expect(() => serializeRunWorkflow(definition, pinned)).toThrow(corrupt('to store'));
  });
});

describe('the stored definition of a run, in the filesystem store', () => {
  let root: string;
  let directory: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'run-workflow-')));
    directory = join(root, 'spec');
    await mkdir(join(root, 'state'));
    await mkdir(directory);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const options = () => ({
    stateRoot: join(root, 'state'),
    specificationDirectory: () => Promise.resolve(directory),
  });
  const store = () => createFilesystemWorkflowStore(options());
  const statePath = () => join(directory, '.execution/specification.yaml');
  const start = { specification: { expected: null, next: record('requirements') } };
  const editFile = async (path: string, edit: (text: string) => string) =>
    writeFile(path, edit(await readFile(path, 'utf8')));
  const specification = async () => (await store().read(SPEC)).specification!;

  it('writes it with the first change of the run and never again', async () => {
    await store().apply(SPEC, { ...start, ...creating([manifest('api')]) });
    const copies = [workflowPath(directory), workflowPath(directory, 'api')];
    const before = await Promise.all(copies.map((path) => readFile(path, 'utf8')));
    expect(await readFile(statePath(), 'utf8')).toContain('version: 5\n');

    const written: string[] = [];
    const watching = createFilesystemWorkflowStoreForTest(options(), (write) => {
      written.push(write.target);

      return Promise.resolve();
    });
    const { value, revision } = await specification();
    await watching.apply(SPEC, {
      specification: {
        expected: revision,
        next: { ...value, run: { ...value.run, position: { state: 'ready', step: 'work' } } },
      },
    });

    expect(written).toEqual(['specification']);
    expect(await Promise.all(copies.map((path) => readFile(path, 'utf8')))).toEqual(before);
    expect((await specification()).value.run.definition).toEqual(value.run.definition);
  });

  it('shows the run whole after a crash between its definition and its state, and finishes it', async () => {
    const targets: string[] = [];
    const crashing = createFilesystemWorkflowStoreForTest(options(), (write) => {
      targets.push(write.target);

      return targets.length === 2 ? Promise.reject(new Error('Crash')) : Promise.resolve();
    });
    await expect(crashing.apply(SPEC, start)).rejects.toThrow('Crash');
    expect(targets).toEqual(['run-workflow', 'specification']);

    expect((await specification()).value).toEqual(record('requirements'));
    await store().apply(SPEC, {});
    expect(await readdir(join(directory, '.execution/history/specification'))).toEqual([
      'workflow.yaml',
    ]);
    expect((await specification()).value).toEqual(record('requirements'));
  });

  it('finishes a profile text a crash left in the journal, and refuses an edited one alone', async () => {
    await store().apply(SPEC, start);
    const profile = runProfileOf('Ask first.\n');
    const crashing = createFilesystemWorkflowStoreForTest(options(), () =>
      Promise.reject(new Error('Crash')),
    );
    await expect(crashing.apply(SPEC, { profiles: [profile] })).rejects.toThrow('Crash');
    const read = () => store().readRunProfile(SPEC, {}, profile.sha256);
    expect(await read()).toBe(profile.text);

    await store().apply(SPEC, {});
    const path = join(
      directory,
      '.execution/history/specification',
      runProfileFileName(profile.sha256),
    );
    expect(await read()).toBe(profile.text);
    await editFile(path, (text) => text.replace('Ask', 'Do'));

    await expect(read()).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });
    expect((await specification()).value).toEqual(record('requirements'));
    await rm(path);
    expect(await read()).toBeUndefined();
    expect((await specification()).value).toEqual(record('requirements'));
  });

  it('refuses the run when its definition is removed, edited or newer, and names the way out', async () => {
    await store().apply(SPEC, start);
    const copy = workflowPath(directory);
    const text = await readFile(copy, 'utf8');
    const refused = (problem: string) =>
      expect(store().read(SPEC)).rejects.toThrow(corrupt(problem));

    await rm(copy);
    await refused('".execution/history/specification/workflow.yaml", is missing. Restore');
    await writeFile(copy, text.replace('A test workflow.', 'Edited.'));
    await refused('is not the one the run started with');
    await writeFile(copy, text.replace('version: 1', 'version: 2'));
    await expect(store().read(SPEC)).rejects.toThrow(newer);
    await writeFile(copy, text);
    await expect(store().read(SPEC)).resolves.toBeDefined();
  });

  it('refuses a state or an entry of a newer version with the same words', async () => {
    const attempt = {
      step: 'work',
      attempt: 1,
      sequence: 1,
      startedAt: '2026-12-24T10:00:00.000Z',
      endedAt: '2026-12-24T10:00:01.000Z',
      outcome: { kind: 'interrupted' as const },
    };
    const { run, ...rest } = record('work');
    await writeRunFiles(directory, { ...rest, run: { ...run, attempts: [attempt] } });
    await editFile(entryPath(directory, 1), (text) => text.replace('version: 4', 'version: 5'));
    await expect(store().read(SPEC)).rejects.toThrow(newer);

    await editFile(statePath(), (text) => text.replace('version: 5', 'version: 6'));
    await expect(store().read(SPEC)).rejects.toThrow(newer);
  });

  it('keeps the previous format for a run without a definition, and adds one a change brings', async () => {
    await writeRunFiles(directory, withoutDefinition(record('requirements')));
    expect(await readFile(statePath(), 'utf8')).toContain('version: 4\n');
    const write = async (run: WorkflowRun) => {
      const { value, revision } = await specification();
      await store().apply(SPEC, {
        specification: { expected: revision, next: { ...value, run } },
      });
    };

    const { definition, ...run } = record('work').run;
    await write(run);
    expect(await readFile(statePath(), 'utf8')).toContain('version: 4\n');
    expect((await specification()).value.run).toEqual(run);

    await write({ ...run, definition: definition! });
    expect(await readFile(statePath(), 'utf8')).toContain('version: 5\n');
    expect((await specification()).value.run).toEqual({ ...run, definition });
  });

  it('refuses a definition that belongs to no run', async () => {
    await store().apply(SPEC, { ...start, ...creating([manifest('api')]) });
    await rm(join(directory, '.execution/tasks/api.yaml'));

    await expect(store().read(SPEC)).rejects.toThrow(corrupt('belongs to no Task run'));
    expect(runRecord('api').run.definition).toBeDefined();
  });
});
