import { expect, it, vi } from 'vitest';

import { answerOnce, askGitOnce, forgetGitAnswers, outsideOfRead } from './ask-once';
import { runSharedWork } from './client-read';

/** Answers 1, 2, 3 … so an answer shows which time it was asked. */
function counting() {
  let times = 0;
  const ask = vi.fn(() => Promise.resolve((times += 1)));

  return { ask, head: () => answerOnce('HEAD', ask) };
}

it('asks a question once in a read, also while the first one still runs', async () => {
  const { ask, head } = counting();
  const seen = await askGitOnce(async () => [
    ...(await Promise.all([head(), head()])),
    await head(),
    // A read inside another one belongs to it.
    await askGitOnce(head),
    await answerOnce('refs', () => Promise.resolve(0)),
  ]);
  expect(seen).toEqual([1, 1, 1, 1, 0]);
  expect(ask).toHaveBeenCalledTimes(1);
});

it('asks again in the next read and outside of one', async () => {
  const { head } = counting();
  expect([await askGitOnce(head), await askGitOnce(head)]).toEqual([1, 2]);
  expect([await head(), await head()]).toEqual([3, 4]);
});

it('asks again after a change, and does not give out an answer from before it', async () => {
  let answer: (value: string) => void = () => undefined;
  const slow = () => new Promise<string>((resolve) => (answer = resolve));
  await askGitOnce(async () => {
    const before = answerOnce('HEAD', slow);
    forgetGitAnswers();
    expect(await answerOnce('HEAD', () => Promise.resolve('after'))).toBe('after');
    answer('before');
    expect(await before).toBe('before');
    expect(await answerOnce('HEAD', () => Promise.resolve('again'))).toBe('after');
  });
});

it('asks again after a failure', async () => {
  const { head } = counting();
  await askGitOnce(async () => {
    await expect(answerOnce('HEAD', () => Promise.reject(new Error('left')))).rejects.toThrow();
    expect(await head()).toBe(1);
  });
});

it('gives nothing to work that outlives the read or is shared with others', async () => {
  const { head } = counting();
  let later: () => Promise<number> = head;
  let goOn: () => void = () => undefined;
  await askGitOnce(async () => {
    expect(await head()).toBe(1);
    expect(await outsideOfRead(head)).toBe(2);
    expect(await runSharedWork(head)).toBe(3);
    const wait = new Promise<void>((resolve) => (goOn = resolve));
    const left = wait.then(head);
    later = () => left;
  });
  goOn();
  expect(await later()).toBe(4);
});
