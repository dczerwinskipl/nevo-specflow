import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { readAutomation } from './feature';
import {
  AUTOMATION_RELATIVE_DIR,
  DAMAGED,
  createFileAutomationStore,
  readForDisplay,
  type StoredAutomation,
} from './store';

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'automation-store-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const record: StoredAutomation = {
  version: 1,
  specId: 'spec-1',
  revision: 3,
  principal: 'someone',
  state: 'on',
  scope: { tasks: ['a'], specificationSteps: [] },
  started: [{ subject: { kind: 'task', specId: 'spec-1', taskId: 'a' }, step: 'one', sequence: 1 }],
  pending: {
    requestId: 'r',
    subject: { kind: 'task', specId: 'spec-1', taskId: 'a' },
    step: 'two',
    after: 1,
    session: { kind: 'reuse', sessionId: 's' },
  },
  specificationReturn: 0,
  standing: { number: 2, kind: 'waiting', cause: 'agent-asks', source: 'x', since: 't' },
  needsYou: [],
  queued: ['a'],
  missing: [],
  progress: { completed: 0, total: 1 },
};

it('keeps one record per Specification', async () => {
  const store = createFileAutomationStore(() => directory);
  expect(await createFileAutomationStore(() => join(directory, 'none')).list()).toEqual([]);
  expect(await store.read('spec-1')).toBeUndefined();
  await store.write(record);
  expect(await store.read('spec-1')).toEqual(record);
  expect(await store.list()).toEqual(['spec-1']);
  expect(await readdir(directory)).toEqual(['spec-1.json']);
});

it.each([
  ['an empty file', ''],
  ['half a record', '{"version":1,'],
  ['a record without its choice', JSON.stringify({ ...record, scope: undefined })],
  ['another version', JSON.stringify({ ...record, version: 2 })],
  ["another Specification's record", JSON.stringify({ ...record, specId: 'spec-2' })],
])('reads %s as damaged, and says so', async (_name, text) => {
  const damaged: string[] = [];
  const store = createFileAutomationStore(
    () => directory,
    (specId) => damaged.push(specId),
  );
  await writeFile(join(directory, 'spec-1.json'), text);
  expect(await store.read('spec-1')).toBe(DAMAGED);
  expect(damaged).toEqual(['spec-1']);
});

it('says apart from that when the file cannot be opened, and rejects for who may write it', async () => {
  const store = createFileAutomationStore(() => directory);
  // Anything but a file fails to open for good, on every system.
  await mkdir(join(directory, 'spec-1.json'));
  await expect(store.read('spec-1')).rejects.toMatchObject({ code: 'EISDIR' });
  const failures: unknown[] = [];
  expect(await readForDisplay(store, 'spec-1', (error) => failures.push(error))).toBe(
    'read-failed',
  );
  expect(failures).toHaveLength(1);
});

it('keeps the last damaged content beside the record, which nothing reads', async () => {
  const failures: unknown[] = [];
  const store = createFileAutomationStore(
    () => directory,
    undefined,
    (specId, error) => failures.push([specId, error]),
  );
  const file = join(directory, 'spec-1.json');
  // Not valid UTF-8: the copy has the bytes as they were.
  for (const content of [Buffer.from('first'), Buffer.from([0x7b, 0xff, 0x00])]) {
    await writeFile(file, content);
    await store.keepDamaged('spec-1');
    await store.write(record);
    expect(await readFile(`${file}.damaged`)).toEqual(content);
  }

  expect((await readdir(directory)).sort()).toEqual(['spec-1.json', 'spec-1.json.damaged']);
  expect(await store.list()).toEqual(['spec-1']);
  expect(await store.read('spec-1')).toEqual(record);
  expect(failures).toEqual([]);

  await rm(file);
  await store.keepDamaged('spec-1');
  expect(failures).toMatchObject([['spec-1', { code: 'ENOENT' }]]);
});

it('refuses an id that is no file name', async () => {
  await expect(createFileAutomationStore(() => directory).read('../x')).rejects.toThrow();
});

it('gives the state and the Tasks of a Specification from the state directory alone', async () => {
  const store = createFileAutomationStore(() => join(directory, AUTOMATION_RELATIVE_DIR));
  expect(await readAutomation(directory, 'spec-1')).toEqual({ state: 'off', tasks: [] });
  await store.write(record);
  expect(await readAutomation(directory, 'spec-1')).toEqual({ state: 'on', tasks: ['a'] });

  // Neither is automation the owner switched off.
  const unreadable = { state: 'unreadable', tasks: [] };
  const file = join(directory, AUTOMATION_RELATIVE_DIR, 'spec-1.json');
  await writeFile(file, '');
  expect(await readAutomation(directory, 'spec-1')).toEqual(unreadable);
  await rm(file);
  await mkdir(file);
  expect(await readAutomation(directory, 'spec-1')).toEqual(unreadable);
});
