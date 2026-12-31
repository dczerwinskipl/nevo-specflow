import { spawn } from 'node:child_process';

import { afterEach, expect, it, vi } from 'vitest';

import { executeGitMutation } from './mutation';

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();

  return { ...original, spawn: vi.fn(original.spawn) };
});

const platform = process.platform;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
});

// On Windows only a detached process stays out of the job object that ends with Node.
it.each([
  ['win32', undefined, false],
  ['win32', true, true],
  ['linux', undefined, true],
  ['linux', true, true],
] as const)(
  'on %s a command that outlives SpecFlow (%s) is detached: %s',
  async (os, outlives, is) => {
    Object.defineProperty(process, 'platform', { value: os });

    const { exitCode } = await executeGitMutation('.', ['--version'], {
      ...(outlives ? { outlivesSpecFlow: outlives } : {}),
    });

    expect(exitCode).toBe(0);
    expect(vi.mocked(spawn).mock.lastCall?.[2]).toMatchObject({ detached: is, windowsHide: true });
  },
);
