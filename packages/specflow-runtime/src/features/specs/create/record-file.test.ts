import { mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeRecordFile, type RecordRenameOptions } from './record-file';

const lockedTarget = () =>
  Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });

describe('writeRecordFile', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'create-record-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  // A progress poll holding the record open makes the rename fail with EPERM on Windows.
  const onWindows = (
    renameImpl: (from: string, to: string) => Promise<void>,
  ): RecordRenameOptions => ({
    platform: 'win32',
    sleep: () => Promise.resolve(),
    fs: { rename: vi.fn(renameImpl) },
  });

  it('retries a rename that a reader blocks for a moment, then publishes the record', async () => {
    const path = join(directory, 'op.json');
    let failures = 2;
    const options = onWindows((from, to) =>
      failures-- > 0 ? Promise.reject(lockedTarget()) : rename(from, to),
    );

    await writeRecordFile(path, '{"version":2}\n', options);

    expect(options.fs?.rename).toHaveBeenCalledTimes(3);
    expect(await readFile(path, 'utf8')).toBe('{"version":2}\n');
    expect(await readdir(directory)).toEqual(['op.json']);
  });

  it('still fails on a rename that stays blocked, leaving no staged file behind', async () => {
    const path = join(directory, 'op.json');
    const options = onWindows(() => Promise.reject(lockedTarget()));

    await expect(writeRecordFile(path, '{}\n', { ...options, attempts: 4 })).rejects.toMatchObject({
      code: 'EPERM',
    });

    expect(options.fs?.rename).toHaveBeenCalledTimes(4);
    expect(await readdir(directory)).toEqual([]);
  });
});
