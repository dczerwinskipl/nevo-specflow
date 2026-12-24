import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';

import type { FindingDecision } from './finding-decision';
import { serializeRunRecord } from './codec';
import {
  createFilesystemWorkflowStore,
  createFilesystemWorkflowStoreForTest,
} from './filesystem-store';
import type { AttemptRecord, SpecificationExecutionRecord, WorkflowRun } from './model';
import { entryPath, writeRunFiles } from './run-files.test-support';
import { joinRun, runEntryFileName, sequenceOfEntryFile, splitRun } from './run-history';
import { creating, manifest, record, runRecord, SPEC } from './store-contract.test-support';
import { stateOfSnapshot } from './validate';

const at = (minute: number) => `2026-12-23T10:${String(minute).padStart(2, '0')}:00.000Z`;

const ended = (sequence: number, extra: Partial<AttemptRecord> = {}): AttemptRecord => ({
  step: 'review',
  attempt: sequence,
  sequence,
  startedAt: at(sequence),
  endedAt: at(sequence),
  outcome: { kind: 'interrupted' },
  ...extra,
});

/** Two ended attempts with a return between them, and a third attempt in progress. */
const run = (): WorkflowRun => ({
  ...record('review').run,
  position: { state: 'active', step: 'review', attempt: 3 },
  attempts: [
    ended(1),
    ended(3, { attempt: 2 }),
    { step: 'review', attempt: 3, sequence: 4, startedAt: at(4) },
  ],
  returns: [{ sequence: 2, at: at(2), from: { state: 'ready', step: 'build' }, to: 'review' }],
});
const specificationRun = (value = run()): SpecificationExecutionRecord => ({
  ...record('review'),
  run: value,
});

const corrupt = { code: 'WORKFLOW_STATE_CORRUPT' };

describe('a run as its state and its history entries', () => {
  it('splits into the active attempt and the entries by sequence, and joins to the same run', () => {
    const { state, entries } = splitRun(run());

    expect(state).toMatchObject({ lastEntry: 3, active: { sequence: 4 } });
    expect(entries.map((entry) => entry.sequence)).toEqual([1, 2, 3]);
    expect(joinRun(state, entries, run().definition)).toEqual(run());
  });

  it('refuses to store a history with a gap or a repeated sequence', () => {
    for (const attempts of [[ended(1), ended(3)], [ended(1), ended(1)], [ended(2)]]) {
      expect(() => splitRun({ ...run(), attempts, returns: [] })).toThrow(
        expect.objectContaining(corrupt) as Error,
      );
    }
  });

  it('names entries so that the names sort in history order', () => {
    expect([1, 42, 1_000_000].map(runEntryFileName)).toEqual([
      '000001.yaml',
      '000042.yaml',
      '1000000.yaml',
    ]);
    expect(sequenceOfEntryFile('000042.yaml')).toBe(42);
    for (const name of ['42.yaml', '0000042.yaml', '000000.yaml', '000042.yml', 'x.yaml']) {
      expect(sequenceOfEntryFile(name)).toBeUndefined();
    }
  });

  it('serializes only the entries that differ from the stored run', () => {
    const pending = ended(1, { confirmation: { state: 'pending' } });
    const stored = { ...run(), attempts: [pending], returns: [] };
    const next = { ...stored, attempts: [pending, ended(2)] };

    const sequences = (value: WorkflowRun, known?: WorkflowRun) =>
      serializeRunRecord(specificationRun(value), known).entries.map((entry) => entry.sequence);
    expect(sequences(next)).toEqual([1, 2]);
    expect(sequences(next, stored)).toEqual([2]);
    expect(sequences({ ...next, attempts: [ended(1), ended(2)] }, next)).toEqual([1]);
  });
});

describe('the files of a run history', () => {
  let root: string;
  let directory: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'run-history-')));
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
  const entry = (sequence: number) => entryPath(directory, sequence);

  it.each<[string, () => Promise<void>]>([
    ['a missing entry', () => rm(entry(2))],
    ['a missing last entry', () => rm(entry(3))],
    [
      'an entry after the last one',
      async () => writeFile(entry(4), await readFile(entry(3), 'utf8')),
    ],
    [
      'an entry under the name of another',
      async () => writeFile(entry(2), await readFile(entry(3), 'utf8')),
    ],
    [
      'an entry stored twice under a name that is not canonical',
      async () =>
        writeFile(
          join(directory, '.execution/history/specification/3.yaml'),
          await readFile(entry(3), 'utf8'),
        ),
    ],
    [
      'an entry of a Task run',
      async () => {
        const task = { ...runRecord('api'), run: run() };
        await writeFile(entry(3), serializeRunRecord(task).entries[2]!.text);
      },
    ],
    [
      'a cut-off entry',
      async () => writeFile(entry(1), (await readFile(entry(1), 'utf8')).slice(0, 60)),
    ],
    [
      'an ended attempt in the state file',
      async () => {
        const path = join(directory, '.execution/specification.yaml');
        const state = parse(await readFile(path, 'utf8')) as { run: { active: object } };
        state.run.active = {
          ...state.run.active,
          endedAt: at(5),
          outcome: { kind: 'interrupted' },
        };
        await writeFile(path, stringify(state));
      },
    ],
    [
      'a history without its state file',
      () => rm(join(directory, '.execution/specification.yaml')),
    ],
    [
      'the history of a Task without a run',
      async () => {
        await writeRunFiles(directory, { ...runRecord('api'), run: run() });
        await rm(join(directory, '.execution/tasks/api.yaml'));
      },
    ],
  ])('fails the read closed on %s', async (_name, damage) => {
    await writeRunFiles(directory, specificationRun());
    expect((await store().read(SPEC)).specification?.value.run).toEqual(run());

    await damage();

    await expect(store().read(SPEC)).rejects.toMatchObject(corrupt);
  });

  it.each<[string, () => Promise<void>, string[]]>([
    ['missing', () => rm(entry(2)), ['"000002.yaml"', 'from Git together']],
    ['damaged', () => writeFile(entry(3), 'x'), ['"000003.yaml"', 'from Git together']],
    [
      'extra',
      async () => writeFile(entry(4), await readFile(entry(3), 'utf8')),
      ['"000004.yaml"', "another branch's version"],
    ],
  ])('names the file of a %s entry and the way out', async (_name, damage, parts) => {
    await writeRunFiles(directory, specificationRun());
    await damage();
    const error = (await store()
      .read(SPEC)
      .catch((reason: unknown) => reason)) as Error;
    for (const part of parts) {
      expect(error.message).toContain(part);
    }
  });

  it('ignores files of a history folder that are no records', async () => {
    await writeRunFiles(directory, specificationRun());
    for (const name of ['.gitkeep', 'Thumbs.db', '000001.yaml.orig']) {
      await writeFile(join(directory, '.execution/history/specification', name), 'x');
    }

    expect((await store().read(SPEC)).specification?.value.run).toEqual(run());
  });

  it('writes the state and one entry when an attempt ends, and leaves the other entries alone', async () => {
    await writeRunFiles(directory, specificationRun());
    const written: string[] = [];
    const recording = createFilesystemWorkflowStore({
      ...options(),
      commits: {
        admit: () =>
          Promise.resolve({
            record: (_summary, writes) => {
              written.push(...writes.map((write) => write.path));

              return Promise.resolve();
            },
          }),
      },
    });
    const { value, revision } = (await recording.read(SPEC)).specification!;
    await recording.apply(SPEC, {
      specification: {
        expected: revision,
        next: {
          ...value,
          run: {
            ...value.run,
            position: { state: 'ready', step: 'review' },
            attempts: value.run.attempts.map((attempt) =>
              attempt.sequence === 4 ? ended(4, { attempt: 3 }) : attempt,
            ),
          },
        },
      },
    });

    expect(written).toEqual([
      '.execution/specification.yaml',
      '.execution/history/specification/000004.yaml',
    ]);
  });

  it('rewrites the one entry whose confirmation is decided', async () => {
    const finished = {
      outcome: { kind: 'transition' as const, transition: 'accepted', artifacts: [] },
    };
    const pending = ended(2, { ...finished, confirmation: { state: 'pending' } });
    await writeRunFiles(
      directory,
      specificationRun({
        ...run(),
        position: { state: 'awaiting-confirmation', step: 'review', attempt: 2 },
        attempts: [ended(1), pending],
        returns: [],
      }),
    );
    const other = await readFile(entry(1), 'utf8');
    const { value, revision } = (await store().read(SPEC)).specification!;
    await store().apply(SPEC, {
      specification: {
        expected: revision,
        next: {
          ...value,
          run: {
            ...value.run,
            position: { state: 'ready', step: 'build' },
            attempts: [value.run.attempts[0]!, ended(2, finished)],
          },
        },
      },
    });

    expect(await readFile(entry(2), 'utf8')).not.toContain('confirmation');
    expect(await readFile(entry(1), 'utf8')).toBe(other);
  });

  it('refuses a change planned before an entry was edited', async () => {
    await writeRunFiles(directory, specificationRun());
    const { value, revision } = (await store().read(SPEC)).specification!;
    const text = await readFile(entry(1), 'utf8');
    await writeFile(entry(1), text.replace(at(1), at(0)));

    await expect(
      store().apply(SPEC, { specification: { expected: revision, next: value } }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
  });

  it('shows a change whole after a crash between its state file and its entries, and finishes it', async () => {
    const seeded = store();
    await seeded.apply(SPEC, creating([manifest('api')]));
    const { value, revision } = (await seeded.read(SPEC)).runs[0]!;
    const targets: string[] = [];
    const crashing = createFilesystemWorkflowStoreForTest(options(), (write) => {
      targets.push(write.target);

      return targets.length === 2 ? Promise.reject(new Error('Crash')) : Promise.resolve();
    });
    const next = {
      ...value,
      run: { ...run(), workflow: value.run.workflow, definition: value.run.definition! },
    };
    await expect(
      crashing.apply(SPEC, { runs: [{ taskId: 'api', expected: revision, next }] }),
    ).rejects.toThrow('Crash');
    expect(targets).toEqual(['task-run', 'run-entry']);

    expect(stateOfSnapshot(await store().read(SPEC)).runs).toEqual([next]);
    // Another writer's file in the place of an entry is never overwritten.
    const foreign = entryPath(directory, 1, 'api');
    await mkdir(dirname(foreign), { recursive: true });
    await writeFile(foreign, 'foreign');
    await expect(store().read(SPEC)).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
    await rm(foreign);
    await store().apply(SPEC, {});
    expect(await readdir(join(directory, '.execution/history/tasks/api'))).toEqual([
      '000001.yaml',
      '000002.yaml',
      '000003.yaml',
      'workflow.yaml',
    ]);
    expect(stateOfSnapshot(await store().read(SPEC)).runs).toEqual([next]);
  });

  it('finishes a finding decision a crash left in the journal, and fails closed on a damaged one', async () => {
    await writeRunFiles(directory, specificationRun());
    const decision: FindingDecision = {
      finding: 'F2',
      state: 'rejected',
      reason: 'Out of scope.',
      at: at(5),
      actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
      after: 3,
    };
    const crashing = createFilesystemWorkflowStoreForTest(options(), () =>
      Promise.reject(new Error('Crash')),
    );
    await expect(crashing.apply(SPEC, { findingDecisions: [decision] })).rejects.toThrow('Crash');
    expect((await store().read(SPEC)).findingDecisions).toEqual([decision]);
    await store().apply(SPEC, {});
    const file = join(directory, '.execution/history/specification/F2.decision.yaml');
    expect((await store().read(SPEC)).findingDecisions).toEqual([decision]);

    await writeFile(file, (await readFile(file, 'utf8')).replace('F2', 'F3'));
    await expect(store().read(SPEC)).rejects.toMatchObject(corrupt);
  });
});
