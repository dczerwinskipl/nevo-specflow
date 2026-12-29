import { applySavedAnswers, type AnswerOutcome, type SavedAnswersRun } from '@nevo/specflow-engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createSavedAnswers } from './saved-answers';

vi.mock('@nevo/specflow-engine', async (original) => ({
  ...(await original<typeof import('@nevo/specflow-engine')>()),
  applySavedAnswers: vi.fn(),
}));
const run = vi.mocked(applySavedAnswers);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  run.mockReset();
});

const found = (...outcomes: AnswerOutcome[]): SavedAnswersRun => ({
  answers: outcomes.map((outcome, index) => ({
    attemptId: index === 0 ? 'attempt' : `attempt-${index}`,
    subject: { kind: 'specification', specId: 'spec' },
    workspaceId: 'workspace',
    decision: 'confirm',
    outcome,
  })),
  unreadable: [],
  truncated: false,
});
const waits = found({ kind: 'waits', waitsFor: 'git-operation' });
const setup = () => {
  const warn = vi.fn();
  const answers = createSavedAnswers(() => Promise.resolve({} as never), warn);

  return { answers, warn };
};

it('looks again while an answer waits, also after a run that failed, and then stops', async () => {
  const { answers, warn } = setup();
  run.mockResolvedValueOnce(waits);
  await answers.apply('workspace');
  expect(run).toHaveBeenLastCalledWith({}, 'workspace');

  run.mockRejectedValueOnce(new Error('unreadable'));
  await vi.advanceTimersByTimeAsync(60_000);
  // What ended the wait may be in any checkout.
  expect(run).toHaveBeenLastCalledWith({}, undefined);
  expect(warn).toHaveBeenCalledTimes(1);

  run.mockResolvedValue(found({ kind: 'applied', postActions: [] }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(run).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);

  run.mockResolvedValueOnce(waits);
  await answers.apply();
  answers.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('looks again after an answer that failed, also when nothing waits', async () => {
  const { answers } = setup();
  const failed = found({ kind: 'failed', reason: { code: 'EIO', message: 'No.' } });
  run.mockResolvedValueOnce(failed);
  await answers.apply('workspace');
  run.mockResolvedValue(found());
  await vi.advanceTimersByTimeAsync(60_000);
  expect(run).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps looking when only the checkout it was asked for has no answer left', async () => {
  const { answers } = setup();
  run.mockResolvedValueOnce(waits);
  await answers.apply();
  run.mockResolvedValueOnce(found());
  await answers.apply('other');
  expect(vi.getTimerCount()).toBe(1);
  answers.stop();
});

it('says in the log which records it could not read, once while they stay the same', async () => {
  const { answers, warn } = setup();
  const broken = { ...found(), unreadable: ['attempt'] };
  for (const next of [broken, broken, found(), { ...found(), truncated: true }]) {
    run.mockResolvedValueOnce(next);
    await answers.apply();
  }

  expect(warn.mock.calls.map(([fields]) => fields as unknown)).toEqual([
    { unreadable: ['attempt'], truncated: false },
    { unreadable: [], truncated: true },
  ]);
});

it('tries a failed commit again until it is made, and says it in the log once', async () => {
  const { answers, warn } = setup();
  const commit = { action: 'commit-execution-state' } as const;
  const failed = found({
    kind: 'applied',
    postActions: [{ ...commit, status: 'failed', code: 'COMMIT_BLOCKED', message: 'No.' }],
    uncommitted: { code: 'COMMIT_BLOCKED', message: 'No.' },
  });
  run.mockResolvedValueOnce(failed).mockResolvedValueOnce(failed);
  await answers.apply('workspace');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(run).toHaveBeenCalledTimes(2);

  run.mockResolvedValueOnce(
    found({ kind: 'applied', postActions: [{ ...commit, status: 'completed' }] }),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  expect(run).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
  expect(warn.mock.calls.map(([fields]) => fields as unknown)).toEqual([
    { attemptId: 'attempt', code: 'COMMIT_BLOCKED' },
  ]);
});

it('looks again for a commit the queue has, and says nothing in the log', async () => {
  const { answers, warn } = setup();
  run.mockResolvedValueOnce(
    found({
      kind: 'applied',
      postActions: [],
      uncommitted: { code: 'COMMIT_QUEUED', message: 'Not made yet.' },
    }),
  );
  await answers.apply('workspace');
  expect(vi.getTimerCount()).toBe(1);
  expect(warn).not.toHaveBeenCalled();
  answers.stop();
});

it('says in the log what was not applied or not committed', async () => {
  const { answers, warn } = setup();
  const reason = { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'It changed.' };
  run.mockResolvedValueOnce(
    found(
      { kind: 'needs-review', reason },
      {
        kind: 'applied',
        postActions: [{ action: 'commit-execution-state', status: 'completed' }],
        uncommitted: { code: 'COMMIT_HELD', message: 'It left out tasks/index.yaml.' },
      },
    ),
  );
  await answers.apply();

  expect(warn.mock.calls.map(([fields]) => fields as unknown)).toEqual([
    { attemptId: 'attempt', code: reason.code },
    { attemptId: 'attempt-1', code: 'COMMIT_HELD' },
  ]);
});

it('looks once for several changes at a time', async () => {
  const { answers } = setup();
  run.mockResolvedValue(found());
  answers.look();
  answers.look();
  await vi.runAllTimersAsync();
  expect(run).toHaveBeenCalledTimes(1);

  answers.look();
  await vi.runAllTimersAsync();
  expect(run).toHaveBeenCalledTimes(2);
});
