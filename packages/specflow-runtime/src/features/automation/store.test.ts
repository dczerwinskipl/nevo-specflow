import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { readAutomation } from './feature';
import { AUTOMATION_RELATIVE_DIR, createFileAutomationStore, type StoredAutomation } from './store';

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
  ['half a record', '{"version":1,'],
  ['another version', JSON.stringify({ ...record, version: 2 })],
  ["another Specification's record", JSON.stringify({ ...record, specId: 'spec-2' })],
])('reads %s as none, and says so', async (_name, text) => {
  const unreadable: string[] = [];
  const store = createFileAutomationStore(
    () => directory,
    (specId) => unreadable.push(specId),
  );
  await writeFile(join(directory, 'spec-1.json'), text);
  expect(await store.read('spec-1')).toBeUndefined();
  expect(unreadable).toEqual(['spec-1']);
});

it('refuses an id that is no file name', async () => {
  await expect(createFileAutomationStore(() => directory).read('../x')).rejects.toThrow();
});

it('gives the state and the Tasks of a Specification from the state directory alone', async () => {
  const store = createFileAutomationStore(() => join(directory, AUTOMATION_RELATIVE_DIR));
  expect(await readAutomation(directory, 'spec-1')).toEqual({ state: 'off', tasks: [] });
  await store.write(record);
  expect(await readAutomation(directory, 'spec-1')).toEqual({ state: 'on', tasks: ['a'] });
});
