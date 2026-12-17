import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitChangesApi } from '../api';
import {
  createFakeCommitChangesApi,
  FAKE_SHA as SHA,
  fakeChangedFile as changedFile,
  fakeManifest as manifestOf,
} from '../api.stories-support';
import { createPatchReader, PatchUnavailableError } from './patchReader';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createPatchReader', () => {
  const files = Array.from({ length: 20 }, (_, index) => changedFile(`src/f${index}.ts`));

  it('joins reads within 20 ms into one request', async () => {
    const api = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const reader = createPatchReader(api, 'spec-1', manifestOf(files));

    const first = reader.read(files[0]!, false);
    await vi.advanceTimersByTimeAsync(10);
    const second = reader.read(files[1]!, false);
    expect(api.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(10);

    expect(api.calls.map((call) => call.paths)).toEqual([['src/f0.ts', 'src/f1.ts']]);
    await expect(first).resolves.toMatchObject({ path: 'src/f0.ts', state: 'patch' });
    await expect(second).resolves.toMatchObject({ path: 'src/f1.ts', state: 'patch' });
  });

  it('sends a full batch of 15 at once and the rest in the next window', async () => {
    const api = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const reader = createPatchReader(api, 'spec-1', manifestOf(files));

    const reads = files.map((file) => reader.read(file, false));
    expect(api.calls.map((call) => call.paths.length)).toEqual([15]);
    await vi.advanceTimersByTimeAsync(20);
    expect(api.calls.map((call) => call.paths.length)).toEqual([15, 5]);
    await Promise.all(reads);
  });

  it('names a rename or copy by its previous path too', async () => {
    const renamed = changedFile('src/New.cs', { status: 'R', previousPath: 'src/Old.cs' });
    const api = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf([renamed]) } });
    const reader = createPatchReader(api, 'spec-1', manifestOf([renamed]));

    const read = reader.read(renamed, false);
    await vi.advanceTimersByTimeAsync(20);
    await read;

    expect(api.calls).toEqual([
      { paths: ['src/New.cs'], previousPaths: ['src/Old.cs'], full: false },
    ]);
  });

  it('resolves a path the answer leaves out as missing', async () => {
    const fake = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const api: CommitChangesApi = {
      manifest: (...args) => fake.manifest(...args),
      patches: async (...args) => ({ ...(await fake.patches(...args)), files: [] }),
    };
    const reader = createPatchReader(api, 'spec-1', manifestOf(files));

    const read = reader.read(files[0]!, false);
    await vi.advanceTimersByTimeAsync(20);

    await expect(read).resolves.toEqual({ path: 'src/f0.ts', state: 'missing' });
  });

  it('fails only the file whose patch was unavailable', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [SHA]: manifestOf(files) },
      answer: (_file, path) =>
        path === 'src/f1.ts'
          ? { path, state: 'unavailable', cause: 'git-timeout' }
          : { path, state: 'patch', patch: '', bytes: 0 },
    });
    const reader = createPatchReader(api, 'spec-1', manifestOf(files));

    const ok = reader.read(files[0]!, false);
    const failed = reader.read(files[1]!, false);
    const rejection = expect(failed).rejects.toBeInstanceOf(PatchUnavailableError);
    await vi.advanceTimersByTimeAsync(20);

    await expect(ok).resolves.toMatchObject({ state: 'patch' });
    await rejection;
  });

  it('reads Load diff alone, in full, without waiting for a window', async () => {
    const api = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const reader = createPatchReader(api, 'spec-1', manifestOf(files));

    await reader.read(files[3]!, true);

    expect(api.calls).toEqual([{ paths: ['src/f3.ts'], previousPaths: [undefined], full: true }]);
  });
});
