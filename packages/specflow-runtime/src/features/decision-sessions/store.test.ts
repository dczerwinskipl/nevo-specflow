import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { createDecisionStartStore, type DecisionStart } from './store';

const start: DecisionStart = {
  decisionId: 'decision-1',
  noteId: 'note-1',
  sessionId: 'session-1',
  turnId: 'turn-1',
  invocationId: 'invocation-1',
  provider: 'claude',
  startedBy: 'automation',
  startedAt: '2026-12-26T12:00:00.000Z',
};
const BROKEN = '11111111-1111-4111-8111-111111111111';
const SPEC = '22222222-2222-4222-8222-222222222222';
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'decision-starts-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

it('finds a start past an unreadable record of another Specification, and names that one otherwise', async () => {
  const store = createDecisionStartStore(() => directory);
  await store.update(SPEC, () => Promise.resolve([start]));
  await writeFile(join(directory, `${BROKEN}.json`), '{"version":1}');
  expect(await store.find(start)).toEqual({ specId: SPEC, start });
  await expect(store.find({ sessionId: 'other', invocationId: 'other' })).rejects.toThrow(BROKEN);
});
