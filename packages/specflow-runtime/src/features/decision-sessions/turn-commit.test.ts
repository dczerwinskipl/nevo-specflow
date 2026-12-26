import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createDecisionStartStore } from './store';
import { createDecisionTurnCommit } from './turn-commit';

const SPEC = '5f0f3c7e-8f5a-4c39-9b27-0a4f7f3f0b11';
const turn = { sessionId: 'session-1', invocationId: 'invocation-1' };
let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'decision-turn-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

async function setup() {
  const store = createDecisionStartStore(() => directory);
  await store.update(SPEC, () =>
    Promise.resolve([
      {
        ...turn,
        decisionId: 'decision-1',
        noteId: 'note-1',
        turnId: 'turn-1',
        provider: 'claude',
        startedBy: 'owner',
        startedAt: '2026-12-26T10:00:00.000Z',
      },
    ]),
  );
  const commit = vi.fn(() => Promise.resolve());
  const onFailure = vi.fn();

  return {
    commit,
    onFailure,
    settled: createDecisionTurnCommit({
      store,
      readNote: () =>
        Promise.resolve({ note: { id: 'note-1', title: 'Question' } } as unknown as AgentNoteEntry),
      commit,
      isBusy: (error) => error instanceof Error && error.message === 'busy',
      onFailure,
    }),
  };
}

it('commits the Turn of a decision under the same operation every time, and no other Turn', async () => {
  const { settled, commit } = await setup();
  await settled({ ...turn, invocationId: 'by-hand' });
  await settled({ ...turn, sessionId: 'another' });
  expect(commit).not.toHaveBeenCalled();

  await settled(turn);
  await settled(turn);
  const [[first], [again]] = commit.mock.calls as unknown as [[object], [object]];
  expect(first).toMatchObject({
    specId: SPEC,
    invocationId: 'invocation-1',
    decisionId: 'decision-1',
    note: { id: 'note-1', title: 'Question' },
  });
  expect(again).toEqual(first);
});

it('passes on only a busy project; what else keeps the commit from being made is reported', async () => {
  const { settled, commit, onFailure } = await setup();
  commit.mockRejectedValueOnce(new Error('busy'));
  await expect(settled(turn)).rejects.toThrow('busy');
  expect(onFailure).not.toHaveBeenCalled();

  const refused = new Error('Files shared with the owner.');
  commit.mockRejectedValueOnce(refused);
  await expect(settled(turn)).resolves.toBeUndefined();
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(refused, turn);
});

it('has nothing to do in a project without decision Sessions', async () => {
  directory = join(directory, 'missing');
  const store = createDecisionStartStore(() => directory);
  await expect(store.find(turn)).resolves.toBeUndefined();
});
