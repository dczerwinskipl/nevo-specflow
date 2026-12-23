import { describe, expect, it, vi } from 'vitest';

import {
  isReadRequest,
  memoizeVerification,
  provenInOperation,
  rememberProvenInOperation,
  runFreshVerification,
  runGitFreeMutation,
  runReadRequest,
  runVerifiedMutation,
} from './request-verification-memo';

describe('verified mutation scope', () => {
  it('shares a verification within the operation', async () => {
    const compute = vi.fn(() => Promise.resolve('proved'));

    await runVerifiedMutation(async () => {
      await memoizeVerification('checkout:a', compute);
      await memoizeVerification('checkout:a', compute);
    });

    expect(compute).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a mutation', runVerifiedMutation],
    ['a read', runReadRequest],
  ])('keeps a fresh verification apart from %s around it', async (_, outer) => {
    let answer = 'outer';
    const read = () => memoizeVerification('checkout:a', () => Promise.resolve(answer));

    await outer(async () => {
      await read();
      answer = 'fresh';

      await expect(
        runFreshVerification(async () => [await read(), isReadRequest()]),
      ).resolves.toEqual(['fresh', false]);
      await expect(read()).resolves.toBe('outer');
    });
  });

  it('verifies in full in a continuation that outlives the operation', async () => {
    const compute = vi.fn(() => Promise.resolve('proved'));
    let release!: () => void;
    const outlived = new Promise<void>((resolve) => {
      release = resolve;
    });
    let late: Promise<unknown> | undefined;

    await runVerifiedMutation(async () => {
      await memoizeVerification('checkout:a', compute);
      rememberProvenInOperation('home', 'evidence');
      // A handler the operation started, which runs after the operation settled.
      late = outlived.then(async () => {
        await memoizeVerification('checkout:a', compute);

        return provenInOperation('home');
      });
    });
    release();

    await expect(late).resolves.toBeUndefined();
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('starts its own operation from a continuation of an ended one', async () => {
    const compute = vi.fn(() => Promise.resolve('proved'));
    let release!: () => void;
    const outlived = new Promise<void>((resolve) => {
      release = resolve;
    });
    let late: Promise<void> | undefined;

    await runVerifiedMutation(() => {
      late = outlived.then(() =>
        runVerifiedMutation(async () => {
          await memoizeVerification('checkout:a', compute);
          await memoizeVerification('checkout:a', compute);
        }),
      );

      return Promise.resolve();
    });
    release();
    await late;

    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('keeps a Git-free mutation and a read disk-only in a continuation of an ended operation', async () => {
    let release!: () => void;
    const outlived = new Promise<void>((resolve) => {
      release = resolve;
    });
    let late: Promise<boolean[]> | undefined;

    await runVerifiedMutation(() => {
      late = outlived.then(async () => [
        await runGitFreeMutation(() => Promise.resolve(isReadRequest())),
        await runReadRequest(() => Promise.resolve(isReadRequest())),
      ]);

      return Promise.resolve();
    });
    release();

    await expect(late).resolves.toEqual([true, true]);
  });
});
