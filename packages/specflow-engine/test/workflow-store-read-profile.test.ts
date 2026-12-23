// Opt-in profile of `workflow.store.read(specId)` (#436) on the real Engine: where one read of a
// Specification's execution state spends its time, and how that grows with the Tasks, the agent
// attempts and the Specifications of the checkout. For the A shapes it also times the reads of #333
// that share the store read (projections, a Session's `stepAttempts`, the workflow opens). Not part of CI: run it with
// `SPECFLOW_STORE_READ_PROFILE=1 pnpm exec vitest run test/workflow-store-read-profile.test.ts --silent=false`
// (add `SPECFLOW_STORE_READ_PROFILE_OUT=<file.json>` to keep the raw numbers). The cold-process
// part needs a current `dist` (`pnpm turbo run build --filter=@nevo/specflow-engine`) and is
// skipped without one.
//
// Fixture: a few real settled agent attempts (one per Task, as in the provenance benchmark) give
// the record texts; each measured shape then rewrites the Specification's Task files from them
// (`T` Tasks, `k` ended attempts per Task, the last one the real settled attempt, the others
// interrupted), so a shape costs seconds instead of half a minute per attempt.
//
// Three ways in, each timed for its first read after the rewrite and as the median / p95 of 20
// reads after 2 warm-ups:
// - `outside a request`: `openWorkflow(engine).store.read` outside any request scope, so
//   Specification discovery verifies with Git (the Changes viewer's provenance check read this way
//   before #436);
// - `read request`: the same call inside `runReadRequest` (discovery verifies from disk only);
// - `store only`: the filesystem store with the Specification directory given, no discovery.
//
// The probe (`support/store-read-probe.ts`) counts fs calls and Git processes and times the parse,
// schema check, hash and validation functions through the `vi.mock` wrappers below. Results:
// tools/benchmarks/workflow-store-read/README.md.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  createSpecificationForTesting,
  inspectActionsForRead,
  openAgentAttempts,
  openWorkflow,
  readAgentSessionAttempts,
} from '../src/testing';
import { runReadRequest } from '../src/project/request-verification-memo';
import { isAttemptCommitOf } from '../src/workflow/checkout-git/commit-changes/provenance';
import { createFilesystemWorkflowStore } from '../src/workflow/state/filesystem-store';
import {
  parseTaskManifest,
  serializeTaskIndex,
  serializeTaskManifest,
} from '../src/tasks/resource/codec';
import type { AttemptRecord, TaskRunRecord } from '../src/workflow/state/model';
import { serializeRunRecord } from '../src/workflow/state/codec';
import { readTaskRun, writeRunFiles } from '../src/workflow/state/run-files.test-support';
import type { TaskManifest } from '../src/tasks/resource/model';
import type { WorkflowStore } from '../src/workflow/state/store';
import {
  agentAttempt,
  autoCommitDocuments,
  engine,
  newSpecification,
  ownerStep,
  put,
  root,
  useAttemptProject,
} from './support/agent-attempt-project';
import { installProbe, record, type Profile } from './support/store-read-probe';

vi.mock('yaml', async (importOriginal) => {
  const { timedSync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('yaml')>();

  return { ...original, parse: timedSync('yaml.parse', original.parse) };
});
vi.mock('typebox/value', async (importOriginal) => {
  const { timedSync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('typebox/value')>();

  return {
    ...original,
    Value: { ...original.Value, Check: timedSync('schema.check', original.Value.Check) },
  };
});
vi.mock('../src/hash', async (importOriginal) => {
  const { timedSync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/hash')>();

  return { ...original, sha256Hex: timedSync('sha256', original.sha256Hex) };
});
vi.mock('../src/workflow/state/codec', async (importOriginal) => {
  const { timedSync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/workflow/state/codec')>();

  return {
    ...original,
    parseSpecificationState: timedSync('parse.specification-run', original.parseSpecificationState),
    parseTaskRunState: timedSync('parse.task-run', original.parseTaskRunState),
    parseRunEntry: timedSync('parse.run-entry', original.parseRunEntry),
  };
});
vi.mock('../src/tasks/resource/codec', async (importOriginal) => {
  const { timedSync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/tasks/resource/codec')>();

  return {
    ...original,
    parseTaskIndex: timedSync('parse.task-index', original.parseTaskIndex),
    parseTaskManifest: timedSync('parse.task-manifest', original.parseTaskManifest),
  };
});
vi.mock('../src/workflow/state/validate', async (importOriginal) => {
  const { timedSync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/workflow/state/validate')>();

  return {
    ...original,
    validateExecutionState: timedSync('validate.execution-state', original.validateExecutionState),
  };
});
vi.mock('../src/specs/discovery', async (importOriginal) => {
  const { timedAsync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/specs/discovery')>();

  return {
    ...original,
    resolveSpecification: timedAsync(
      'discovery.resolve-specification',
      original.resolveSpecification,
      'discovery',
    ),
  };
});
vi.mock('../src/specs/repository', async (importOriginal) => {
  const { timedAsync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/specs/repository')>();

  return {
    ...original,
    listWorkspaceSpecifications: timedAsync(
      'discovery.list-specifications',
      original.listWorkspaceSpecifications,
    ),
  };
});
vi.mock('../src/workflow/state/filesystem-store', async (importOriginal) => {
  const { timedAsync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/workflow/state/filesystem-store')>();

  return {
    ...original,
    createFilesystemWorkflowStore: (
      ...args: Parameters<typeof original.createFilesystemWorkflowStore>
    ) => {
      const store = original.createFilesystemWorkflowStore(...args);

      return { ...store, read: timedAsync('store.read', store.read.bind(store)) };
    },
  };
});
vi.mock('../src/specs/definitions/loader', async (importOriginal) => {
  const { timedAsync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/specs/definitions/loader')>();

  return {
    ...original,
    loadDefinitions: timedAsync('open.load-definitions', original.loadDefinitions),
  };
});
vi.mock('../src/workflow/definitions/catalogue', async (importOriginal) => {
  const { timedSync } = await import('./support/store-read-probe');
  const original = await importOriginal<typeof import('../src/workflow/definitions/catalogue')>();

  return {
    ...original,
    resolveExecutionCatalogue: timedSync(
      'open.resolve-catalogue',
      original.resolveExecutionCatalogue,
    ),
  };
});
vi.mock('../src/project/workspace/registry/registry', async (importOriginal) => {
  const { timedAsync } = await import('./support/store-read-probe');
  const original =
    await importOriginal<typeof import('../src/project/workspace/registry/registry')>();

  return {
    ...original,
    readWorkspaceRegistry: timedAsync('discovery.read-registry', original.readWorkspaceRegistry),
    verifyWorkspaceRoot: timedAsync('discovery.verify-workspace', original.verifyWorkspaceRoot),
    inspectRegisteredWorkspace: timedAsync(
      'discovery.inspect-workspace',
      original.inspectRegisteredWorkspace,
    ),
  };
});

const enabled = Boolean(process.env.SPECFLOW_STORE_READ_PROFILE);
if (enabled) {
  useAttemptProject('specflow-store-read-profile-');
}

const SEED_TASKS = 3;
const RUNS = 20;
const id = (index: number) => `t${String(index).padStart(3, '0')}`;

interface Shape {
  readonly name: string;
  readonly tasks: number;
  /** Ended agent attempts per Task (0: no run record). */
  readonly perTask: number;
  /** Other Specifications in the checkout (the template has one). */
  readonly others: number;
}

/** 1 attempt per Task (A), 10 Tasks with more attempts (B), Tasks without runs (C), checkout (D). */
const ALL_SHAPES: readonly Shape[] = [
  ...[10, 30, 60, 120].map((tasks) => ({ name: 'A', tasks, perTask: 1, others: 1 })),
  ...[3, 6, 12].map((perTask) => ({ name: 'B', tasks: 10, perTask, others: 1 })),
  ...[10, 50, 100].map((tasks) => ({ name: 'C', tasks, perTask: 0, others: 1 })),
  ...[20, 50].map((others) => ({ name: 'D', tasks: 60, perTask: 1, others })),
];
/** `SPECFLOW_STORE_READ_PROFILE_ONLY=A,D` measures those series only. */
const only = process.env.SPECFLOW_STORE_READ_PROFILE_ONLY?.split(',');
const SHAPES = ALL_SHAPES.filter((shape) => !only || only.includes(shape.name));

const sorted = (values: readonly number[]) => [...values].sort((a, b) => a - b);
const median = (values: readonly number[]) => sorted(values)[Math.floor(values.length / 2)]!;
const p95 = (values: readonly number[]) =>
  sorted(values)[Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)]!;

interface Seed {
  readonly manifest: TaskManifest;
  readonly document: string;
  readonly run: TaskRunRecord;
}

/** `k` ended attempts of the seed's agent step: the last one the real one, the others interrupted. */
function runWith(seed: TaskRunRecord, taskId: string, k: number): TaskRunRecord {
  const attempts = seed.run.attempts;
  const agentAt = attempts.findLastIndex((record) => record.hostData !== undefined);
  const agent = attempts[agentAt]!;
  expect(agent.attempt).toBe(1);
  expect(seed.run.returns).toEqual([]);
  expect(['active', 'awaiting-confirmation']).not.toContain(seed.run.position.state);
  // Each copy is a deep clone: `yaml` would write a shared object once and alias it, which the
  // codec refuses (`maxAliasCount: 0`).
  const copies: AttemptRecord[] = Array.from({ length: k }, (_, index) => {
    const agent = structuredClone(attempts[agentAt]!);
    const binding = { ...agent.hostData!, attemptId: randomUUID() };
    if (index === k - 1) {
      return { ...agent, attempt: index + 1, hostData: binding };
    }

    const { confirmation: _confirmation, outcome: _outcome, ...rest } = agent;

    return {
      ...rest,
      attempt: index + 1,
      hostData: binding,
      outcome: { kind: 'interrupted' },
    };
  });
  const after = attempts
    .slice(agentAt + 1)
    .map((record) =>
      record.step === agent.step ? { ...record, attempt: record.attempt + k - 1 } : record,
    );
  const all = [...attempts.slice(0, agentAt), ...copies, ...after].map((record, index) => ({
    ...record,
    sequence: index + 1,
  }));

  return { ...seed, taskId, run: { ...seed.run, attempts: all } };
}

/** Rewrite the Specification's Task files to the shape. */
async function writeShape(directory: string, seed: Seed, shape: Shape): Promise<void> {
  await rm(join(directory, 'tasks'), { recursive: true, force: true });
  await rm(join(directory, '.execution', 'tasks'), { recursive: true, force: true });
  await rm(join(directory, '.execution', 'history', 'tasks'), { recursive: true, force: true });
  const ids = Array.from({ length: shape.tasks }, (_, index) => id(index));
  await mkdir(join(directory, 'tasks'), { recursive: true });
  await mkdir(join(directory, '.execution', 'tasks'), { recursive: true });
  await writeFile(
    join(directory, 'tasks', 'index.yaml'),
    serializeTaskIndex({ tasks: ids.map((taskId) => ({ id: taskId })) }),
  );
  for (const [index, taskId] of ids.entries()) {
    await mkdir(join(directory, 'tasks', taskId), { recursive: true });
    await writeFile(
      join(directory, 'tasks', taskId, 'task.yaml'),
      serializeTaskManifest({
        ...seed.manifest,
        id: taskId,
        title: `Task ${index}`,
        dependsOn: [],
      }),
    );
    await writeFile(join(directory, 'tasks', taskId, 'task.md'), seed.document);
    if (shape.perTask > 0) {
      await writeRunFiles(directory, runWith(seed.run, taskId, shape.perTask));
    }
  }
}

interface Timed {
  readonly first: number;
  readonly median: number;
  readonly p95: number;
  /** The 10 measured reads together. */
  readonly profile: Profile;
  readonly firstProfile: Profile;
}

async function timeReads(read: () => Promise<unknown>, runs = RUNS): Promise<Timed> {
  let started = performance.now();
  const { profile: firstProfile } = await record(read);
  const first = performance.now() - started;
  await read();
  await read();
  const times: number[] = [];
  const { profile } = await record(async () => {
    for (let run = 0; run < runs; run += 1) {
      started = performance.now();
      await read();
      times.push(performance.now() - started);
    }
  });

  return { first, median: median(times), p95: p95(times), profile, firstProfile };
}

const fmt = (value: number, digits = 1) => value.toFixed(digits);

/** The per-read numbers of a profile of `reads` reads. */
function perRead(profile: Profile, reads: number) {
  const fsBy = (where: 'discovery' | 'store') => {
    let count = 0;
    let ms = 0;
    const kinds: Record<string, number> = {};
    for (const [key, entry] of profile.fs) {
      const [phase, kind] = key.split(':') as [string, string];
      if (phase === where) {
        count += entry.count;
        ms += entry.ms;
        kinds[kind] = (kinds[kind] ?? 0) + entry.count / reads;
      }
    }

    return { count: count / reads, ms: ms / reads, kinds };
  };

  const span = (key: string) => {
    const entry = profile.spans.get(key);

    return {
      count: (entry?.count ?? 0) / reads,
      inclusive: (entry?.inclusive ?? 0) / reads,
      self: (entry?.self ?? 0) / reads,
    };
  };

  const selfOf = (where: string, prefix: string) =>
    [...profile.spans]
      .filter(([key]) => key.startsWith(`${where}:${prefix}`))
      .reduce((sum, [, entry]) => sum + entry.self, 0) / reads;
  // Same path touched more than once by the same kind of call within one read.
  let repeated = 0;
  let distinct = 0;
  for (const calls of profile.paths.values()) {
    distinct += 1;
    repeated += calls - reads;
  }

  return {
    discovery: span('store:discovery.resolve-specification').inclusive,
    fsDiscovery: fsBy('discovery'),
    fsStore: fsBy('store'),
    bytes: profile.bytes / reads,
    git: { count: profile.git.count / reads, ms: profile.git.ms / reads },
    gitCommands: Object.fromEntries(
      [...profile.git.commands].map(([key, count]) => [key, count / reads]),
    ),
    yaml: { discovery: selfOf('discovery', 'yaml.parse'), store: selfOf('store', 'yaml.parse') },
    schema: {
      discovery: selfOf('discovery', 'schema.check'),
      store: selfOf('store', 'schema.check'),
    },
    sha256: selfOf('discovery', 'sha256') + selfOf('store', 'sha256'),
    parseOther: selfOf('store', 'parse.'),
    validate: span('store:validate.execution-state').inclusive,
    spans: Object.fromEntries(
      [...profile.spans].map(([key, entry]) => [
        key,
        {
          count: entry.count / reads,
          inclusive: entry.inclusive / reads,
          self: entry.self / reads,
        },
      ]),
    ),
    distinctPathCalls: distinct,
    repeatedPathCalls: repeated / reads,
    repeatedPaths: [...profile.paths]
      .filter(([, calls]) => calls > reads)
      .map(([key, calls]) => `${(calls / reads).toFixed(0)}× ${key}`)
      .slice(0, 40),
  };
}

/** Self and total CPU time by function of a sampled profile, and by area. */
function cpuSummary(profile: {
  nodes: {
    id: number;
    callFrame: { functionName: string; url: string; lineNumber: number };
    children?: number[];
  }[];
  samples?: number[];
  timeDeltas?: number[];
}) {
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const where = (url: string) => {
    if (!url) {
      return '';
    }

    try {
      const path = url.startsWith('file:') ? fileURLToPath(url) : url;

      return relative(repo, path)
        .replaceAll('\\', '/')
        .replace(/^.*node_modules\//u, '');
    } catch {
      return url;
    }
  };

  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map<number, number>();
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) {
      parent.set(child, node.id);
    }
  }

  const keyOf = (nodeId: number) => {
    const frame = nodes.get(nodeId)!.callFrame;

    return `${frame.functionName || '(anonymous)'} ${where(frame.url)}:${frame.lineNumber + 1}`;
  };

  const area = (nodeId: number) => {
    const frame = nodes.get(nodeId)!.callFrame;
    const path = where(frame.url);
    if (!path) {
      return frame.functionName.startsWith('(') ? frame.functionName : 'native';
    }

    if (path.startsWith('node:')) {
      return 'node internals';
    }

    if (path.startsWith('yaml/')) {
      return 'yaml';
    }

    if (path.startsWith('typebox/')) {
      return 'typebox';
    }

    if (path.includes('/test/')) {
      return 'probe (test)';
    }

    return path.startsWith('packages/') ? path.split('/').slice(0, 4).join('/') : path;
  };

  const self = new Map<string, number>();
  const total = new Map<string, number>();
  const areas = new Map<string, number>();
  let all = 0;
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  for (const [index, nodeId] of samples.entries()) {
    const ms = (deltas[index] ?? 0) / 1000;
    all += ms;
    const key = keyOf(nodeId);
    self.set(key, (self.get(key) ?? 0) + ms);
    areas.set(area(nodeId), (areas.get(area(nodeId)) ?? 0) + ms);
    const seen = new Set<string>();
    for (let at: number | undefined = nodeId; at !== undefined; at = parent.get(at)) {
      const frameKey = keyOf(at);
      if (!seen.has(frameKey)) {
        seen.add(frameKey);
        total.set(frameKey, (total.get(frameKey) ?? 0) + ms);
      }
    }
  }

  const top = (map: Map<string, number>, count: number) =>
    [...map].sort((left, right) => right[1] - left[1]).slice(0, count);

  return { all, self: top(self, 30), total: top(total, 45), areas: top(areas, 20) };
}

async function cpuProfile(read: () => Promise<unknown>, reads: number) {
  const session = new Session();
  session.connect();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 100 });
    await session.post('Profiler.start');
    for (let run = 0; run < reads; run += 1) {
      await read();
    }

    const { profile } = await session.post('Profiler.stop');

    return cpuSummary(profile);
  } finally {
    session.disconnect();
  }
}

/** First and later reads in a fresh Node process each, on the built `dist`. */
function coldProcess(specId: string, processes: number) {
  const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'testing.js');
  if (!existsSync(dist)) {
    return undefined;
  }

  return {
    dist,
    run: async () => {
      const folder = await mkdtemp(join(tmpdir(), 'specflow-store-read-cold-'));
      const script = join(folder, 'cold-read.mjs');
      await writeFile(
        script,
        [
          'const [distUrl, cwd, specId] = process.argv.slice(2);',
          'const importing = performance.now();',
          'const engineModule = await import(distUrl);',
          'const opening = performance.now();',
          'const engine = await engineModule.openSpecFlowEngine({ cwd });',
          'const workflow = await engineModule.openWorkflow(engine);',
          'const opened = performance.now();',
          'const read = () => workflow.store.read(specId);',
          'const times = [];',
          'for (let run = 0; run < 6; run += 1) {',
          '  const started = performance.now();',
          '  await read();',
          '  times.push(performance.now() - started);',
          '}',
          'console.log(JSON.stringify({ importMs: opening - importing, openMs: opened - opening, times }));',
          '',
        ].join('\n'),
      );
      try {
        const results: { importMs: number; openMs: number; times: number[] }[] = [];
        for (let run = 0; run < processes; run += 1) {
          results.push(
            JSON.parse(
              execFileSync(process.execPath, [script, pathToFileURL(dist).href, root, specId], {
                encoding: 'utf8',
              })
                .trim()
                .split('\n')
                .at(-1)!,
            ) as (typeof results)[number],
          );
        }

        return results;
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  };
}

const SCENARIO_RUNS = 10;

/**
 * The reads of #333 as the Runtime makes them, each opening its workflow per request: the
 * Specification and a Task projection (`inspectActionsForRead`, the workflow feature's port) and a
 * Session's `stepAttempts` (`sessionStepAttempts`: `openAgentAttempts`, then
 * `readAgentSessionAttempts` over its workflow and journal store with the Session limit of 50); plus
 * the opens alone.
 * Also the Changes viewer's provenance check (`isAttemptCommitOf`, as `openAttemptCommit` calls
 * it) for a commit no attempt made, so it looks up every attempt's journal. The synthetic attempts
 * have no journals, so the journal reads find nothing (their cost is in the provenance benchmark).
 */
async function issue333Scenarios(specId: string, sessionId: string) {
  const subject = { kind: 'specification', specId } as const;
  const task = { kind: 'task', specId, taskId: id(0) } as const;
  const open = () => openWorkflow(engine);
  const attempts = await openAgentAttempts(engine);
  const timed = {
    'Provenance check': await timeReads(async () => {
      expect(await isAttemptCommitOf(attempts, specId, 'f'.repeat(40))).toBe(false);
    }, SCENARIO_RUNS),
    openWorkflow: await timeReads(open, SCENARIO_RUNS),
    openAgentAttempts: await timeReads(() => openAgentAttempts(engine), SCENARIO_RUNS),
    'Specification projection': await timeReads(
      async () => inspectActionsForRead(await open(), subject),
      SCENARIO_RUNS,
    ),
    'Task projection': await timeReads(
      async () => inspectActionsForRead(await open(), task),
      SCENARIO_RUNS,
    ),
    'Session stepAttempts': await timeReads(async () => {
      const opened = await openAgentAttempts(engine);
      const attempts = await readAgentSessionAttempts(
        opened.workflow,
        opened.journal,
        specId,
        sessionId,
        50,
      );
      expect(attempts.length).toBeGreaterThan(0);
    }, SCENARIO_RUNS),
  };

  return { timed };
}

describe.skipIf(!enabled)('workflow.store.read profile (#436)', () => {
  it('splits one read of the execution state into its parts', async () => {
    installProbe();
    await autoCommitDocuments(false);
    const spec = await newSpecification('Store read profile');
    for (let step = 0; step < 3; step += 1) {
      await ownerStep(spec);
    }

    await ownerStep(spec, {
      tasks: Array.from({ length: SEED_TASKS }, (_, index) => ({
        id: id(index),
        title: `Task ${index}`,
        type: 'implementation',
      })),
    });
    await ownerStep(spec, { result: 'pass', feedback: 'Ready.' });
    for (let index = 0; index < SEED_TASKS; index += 1) {
      const paths = [`src/${id(index)}/f.ts`];
      const attempt = await agentAttempt(spec, {
        subject: { kind: 'task', specId: spec.specId, taskId: id(index) },
        step: 'implement',
        archetype: 'implementer',
        declared: paths,
        work: async () => {
          for (const path of paths) {
            await put(path, `export const value = ${index};\n`);
          }
        },
      });
      expect(await attempt.finalize(attempt.agent)).toMatchObject({ kind: 'finished' });
    }

    const directory = join(root, spec.directory);
    const seedId = id(SEED_TASKS - 1);
    const seed: Seed = {
      manifest: parseTaskManifest(
        await readFile(join(directory, 'tasks', seedId, 'task.yaml'), 'utf8'),
        seedId,
      ),
      document: await readFile(join(directory, 'tasks', seedId, 'task.md'), 'utf8'),
      run: await readTaskRun(directory, seedId),
    };

    const workflow = await openWorkflow(engine);
    const storeOnly: WorkflowStore = createFilesystemWorkflowStore({
      stateRoot: engine.context.project.stateRoot,
      specificationDirectory: () => Promise.resolve(directory),
    });
    const modes = {
      'outside a request': () => workflow.store.read(spec.specId),
      'read request': () => runReadRequest(() => workflow.store.read(spec.specId)),
      'store only': () => storeOnly.read(spec.specId),
    } as const;

    // Warm the code paths (JIT, module state) on the seed before the first measured shape.
    for (const read of Object.values(modes)) {
      for (let run = 0; run < 5; run += 1) {
        await read();
      }
    }

    // All synthetic attempts keep the seed attempt's Session (its actor), so that Session names
    // every attempt of the shape, as the Session of #333 named 50.
    const seedActor = seed.run.run.attempts.findLast((record) => record.hostData)?.actor;
    const sessionId = seedActor?.class === 'agent' ? seedActor.details.sessionId : undefined;
    expect(sessionId).toBeDefined();
    const scenarios: ({ tasks: number } & Awaited<ReturnType<typeof issue333Scenarios>>)[] = [];
    let others = 1;
    const results: {
      shape: Shape;
      attempts: number;
      bytesOnDisk: number;
      modes: Record<
        string,
        {
          first: number;
          median: number;
          p95: number;
          per: ReturnType<typeof perRead>;
          firstPer: ReturnType<typeof perRead>;
        }
      >;
    }[] = [];
    let cpu: Record<string, ReturnType<typeof cpuSummary>> = {};
    let cold: Record<string, unknown> | undefined;
    for (const shape of SHAPES) {
      while (others < shape.others) {
        await createSpecificationForTesting(engine, {
          operationId: randomUUID(),
          title: `Other ${others}`,
          created: '2026-11-23',
          archetype: { id: 'feature', version: 1 },
          target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
        });
        others += 1;
      }

      await writeShape(directory, seed, shape);
      const snapshot = await workflow.store.read(spec.specId);
      expect(snapshot.issues).toEqual([]);
      expect(snapshot.runs).toHaveLength(shape.perTask > 0 ? shape.tasks : 0);
      expect(snapshot.manifests).toHaveLength(shape.tasks);
      const bytesOnDisk = snapshot.runs.reduce((sum, entry) => {
        const { state, entries } = serializeRunRecord(entry.value);

        return sum + Buffer.byteLength([state, ...entries.map((stored) => stored.text)].join(''));
      }, 0);
      const entry: (typeof results)[number] = {
        shape,
        attempts: shape.tasks * shape.perTask,
        bytesOnDisk,
        modes: {},
      };
      // A fresh rewrite before each way in, so each first read meets files it has not read yet.
      for (const [mode, read] of Object.entries(modes)) {
        await writeShape(directory, seed, shape);
        const timed = await timeReads(read);
        entry.modes[mode] = {
          first: timed.first,
          median: timed.median,
          p95: timed.p95,
          per: perRead(timed.profile, RUNS),
          firstPer: perRead(timed.firstProfile, 1),
        };
      }

      results.push(entry);
      if (shape.name === 'A') {
        scenarios.push({
          tasks: shape.tasks,
          ...(await issue333Scenarios(spec.specId, sessionId!)),
        });
      }

      console.info(
        `${shape.name} T=${shape.tasks} k=${shape.perTask} specs=${shape.others + 1}: ` +
          Object.entries(entry.modes)
            .map(([mode, timed]) => `${mode} ${fmt(timed.median)} ms (first ${fmt(timed.first)})`)
            .join(', '),
      );

      if (shape.name === 'A' && shape.tasks === 60) {
        cpu = {
          'outside a request': await cpuProfile(modes['outside a request'], RUNS),
          'read request': await cpuProfile(modes['read request'], RUNS),
          'store only': await cpuProfile(modes['store only'], RUNS),
        };
        // Only the way in outside a request: the bundled `dist` exports neither `runReadRequest` nor the
        // filesystem store.
        const fresh = coldProcess(spec.specId, 3);
        cold = fresh ? { 'outside a request': await fresh.run() } : undefined;
      }
    }

    const lines: string[] = [];
    lines.push(
      '| Shape | Tasks | Attempts | Specs | Mode | First | Median | p95 | Discovery | Git procs | Git ms | fs calls (disc / store) | fs ms (disc / store) | Bytes read | yaml (disc / store) | schema (disc / store) | sha256 | validate | Repeated path calls |',
      '| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    for (const result of results) {
      for (const [mode, timed] of Object.entries(result.modes)) {
        const per = timed.per;
        lines.push(
          `| ${result.shape.name} | ${result.shape.tasks} | ${result.attempts} | ${result.shape.others + 1} | ${mode} | ` +
            `${fmt(timed.first)} | ${fmt(timed.median)} | ${fmt(timed.p95)} | ${fmt(per.discovery)} | ` +
            `${fmt(per.git.count, 0)} | ${fmt(per.git.ms)} | ${fmt(per.fsDiscovery.count, 0)} / ${fmt(per.fsStore.count, 0)} | ` +
            `${fmt(per.fsDiscovery.ms)} / ${fmt(per.fsStore.ms)} | ${fmt(per.bytes / 1024)} KiB | ` +
            `${fmt(per.yaml.discovery)} / ${fmt(per.yaml.store)} | ${fmt(per.schema.discovery)} / ${fmt(per.schema.store)} | ` +
            `${fmt(per.sha256)} | ${fmt(per.validate)} | ${fmt(per.repeatedPathCalls, 0)} |`,
        );
      }
    }

    const scenarioLines = [
      '| Tasks | Scenario | First | Median | p95 | store.read calls | store.read ms | loadDefinitions calls / ms | resolve catalogue ms | Git procs | fs calls |',
      '| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ];
    for (const row of scenarios) {
      for (const [name, timed] of Object.entries(row.timed)) {
        const per = perRead(timed.profile, SCENARIO_RUNS);
        const span = (key: string) => per.spans[key] ?? { count: 0, inclusive: 0, self: 0 };
        const reads = span('store:store.read');
        const definitions = span('store:open.load-definitions');
        scenarioLines.push(
          `| ${row.tasks} | ${name} | ${fmt(timed.first)} | ${fmt(timed.median)} | ${fmt(timed.p95)} | ` +
            `${fmt(reads.count, 0)} | ${fmt(reads.inclusive)} | ${fmt(definitions.count, 0)} / ${fmt(definitions.inclusive)} | ` +
            `${fmt(span('store:open.resolve-catalogue').inclusive)} | ${fmt(per.git.count, 0)} | ` +
            `${fmt(per.fsDiscovery.count + per.fsStore.count, 0)} |`,
        );
      }
    }

    console.info(
      `#333 scenarios, median of ${SCENARIO_RUNS} (ms per read):\n${scenarioLines.join('\n')}`,
    );
    const a60 = results.find((result) => result.shape.name === 'A' && result.shape.tasks === 60)!;
    const details = Object.fromEntries(
      Object.entries(a60.modes).map(([mode, timed]) => [
        mode,
        {
          fsKinds: { discovery: timed.per.fsDiscovery.kinds, store: timed.per.fsStore.kinds },
          gitCommands: timed.per.gitCommands,
          spans: timed.per.spans,
          repeatedPaths: timed.per.repeatedPaths,
          first: {
            fsKinds: {
              discovery: timed.firstPer.fsDiscovery.kinds,
              store: timed.firstPer.fsStore.kinds,
            },
            git: timed.firstPer.git,
          },
        },
      ]),
    );
    console.info(
      `store.read profile, median of ${RUNS} after 2 warm-ups (ms per read):\n${lines.join('\n')}`,
    );
    console.info(`A, 60 Tasks: per-read details\n${JSON.stringify(details, null, 1)}`);
    for (const [mode, summary] of Object.entries(cpu)) {
      console.info(
        `CPU profile, ${mode}, ${RUNS} reads, ${fmt(summary.all)} ms sampled\n` +
          `areas (self ms): ${summary.areas.map(([key, ms]) => `${key} ${fmt(ms)}`).join('; ')}\n` +
          `top self:\n${summary.self.map(([key, ms]) => `  ${fmt(ms)} ${key}`).join('\n')}\n` +
          `top total:\n${summary.total.map(([key, ms]) => `  ${fmt(ms)} ${key}`).join('\n')}`,
      );
    }

    console.info(
      cold
        ? `Cold process (A, 60 Tasks), 6 reads each in a fresh process:\n${JSON.stringify(cold)}`
        : 'Cold process: skipped (no dist; build @nevo/specflow-engine first).',
    );
    if (process.env.SPECFLOW_STORE_READ_PROFILE_OUT) {
      await writeFile(
        process.env.SPECFLOW_STORE_READ_PROFILE_OUT,
        JSON.stringify(
          {
            results,
            details,
            cpu,
            cold,
            scenarios: scenarios.map((row) => ({
              tasks: row.tasks,
              timed: Object.fromEntries(
                Object.entries(row.timed).map(([name, timed]) => [
                  name,
                  {
                    first: timed.first,
                    median: timed.median,
                    p95: timed.p95,
                    per: perRead(timed.profile, SCENARIO_RUNS),
                  },
                ]),
              ),
            })),
          },
          null,
          1,
        ),
      );
    }
  }, 7_200_000);
});
