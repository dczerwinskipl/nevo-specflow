import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitChangesApi } from '../api';
import {
  createFakeCommitChangesApi,
  FAKE_READ_KEY,
  FAKE_SHA as SHA,
  fakeChangedFile as changedFile,
  fakeManifest as manifestOf,
  fakeWorktree,
} from '../api.stories-support';
import { createPatchReader, PatchUnavailableError } from './patchReader';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const SOURCE = { kind: 'commit', specId: 'spec-1', sha: SHA } as const;

const noStale = () => {
  throw new Error('not stale');
};

describe('createPatchReader', () => {
  const files = Array.from({ length: 20 }, (_, index) => changedFile(`src/f${index}.ts`));

  it('joins reads within 20 ms into one request', async () => {
    const api = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const reader = createPatchReader(api, SOURCE, manifestOf(files), noStale);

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
    const reader = createPatchReader(api, SOURCE, manifestOf(files), noStale);

    const reads = files.map((file) => reader.read(file, false));
    expect(api.calls.map((call) => call.paths.length)).toEqual([15]);
    await vi.advanceTimersByTimeAsync(20);
    expect(api.calls.map((call) => call.paths.length)).toEqual([15, 5]);
    await Promise.all(reads);
  });

  it('names a rename or copy by its previous path too', async () => {
    const renamed = changedFile('src/New.cs', { status: 'R', previousPath: 'src/Old.cs' });
    const api = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf([renamed]) } });
    const reader = createPatchReader(api, SOURCE, manifestOf([renamed]), noStale);

    const read = reader.read(renamed, false);
    await vi.advanceTimersByTimeAsync(20);
    await read;

    expect(api.calls).toEqual([
      { paths: ['src/New.cs'], previousPaths: ['src/Old.cs'], full: false },
    ]);
  });

  it('keeps an uncommitted file’s patch for as long as Git says the same of the file', () => {
    const file = { path: 'src/a.ts', oldMode: '100644', newMode: '100644' };
    const revision = (change: object) =>
      createPatchReader(
        createFakeCommitChangesApi({ commits: {} }),
        { kind: 'worktree', specId: 'spec-1' },
        fakeWorktree([{ ...file, ...change }]),
        noStale,
      ).revisionOf('src/a.ts');

    expect(revision({ kind: 'code' })).toBe(revision({}));
    const others = [
      { content: '2'.repeat(64) },
      { status: 'D' },
      { oldMode: '100755' },
      { newMode: '100755' },
      { unmerged: true },
      { status: 'R', previousPath: 'src/b.ts' },
    ].map(revision);
    expect(new Set([revision({}), ...others]).size).toBe(7);
  });

  it('resolves a path the answer leaves out as missing', async () => {
    const fake = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const api: CommitChangesApi = {
      ...fake,
      patches: async (...args) => ({ ...(await fake.patches(...args)), files: [] }),
    };
    const reader = createPatchReader(api, SOURCE, manifestOf(files), noStale);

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
    const reader = createPatchReader(api, SOURCE, manifestOf(files), noStale);

    const ok = reader.read(files[0]!, false);
    const failed = reader.read(files[1]!, false);
    const rejection = expect(failed).rejects.toBeInstanceOf(PatchUnavailableError);
    await vi.advanceTimersByTimeAsync(20);

    await expect(ok).resolves.toMatchObject({ state: 'patch' });
    await rejection;
  });

  it('reads Load diff alone, in full, without waiting for a window', async () => {
    const api = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const reader = createPatchReader(api, SOURCE, manifestOf(files), noStale);

    await reader.read(files[3]!, true);

    expect(api.calls).toEqual([{ paths: ['src/f3.ts'], previousPaths: [undefined], full: true }]);
  });

  it('sends the manifest read key, and on its refusal asks for the manifest again once', async () => {
    const stale = vi.fn();
    const current = manifestOf(files, 'repo-1', '1'.repeat(32));
    const fake = createFakeCommitChangesApi({ commits: { [SHA]: current } });
    const patches = vi.fn<CommitChangesApi['patches']>((...args) => fake.patches(...args));
    const api: CommitChangesApi = { ...fake, manifest: () => Promise.resolve(current), patches };
    // Read under the old key: the Runtime's settings changed since.
    const reader = createPatchReader(api, SOURCE, manifestOf(files), stale);
    expect(reader.readKey).toBe(FAKE_READ_KEY);

    const batched = reader.read(files[0]!, false);
    const rejection = expect(batched).rejects.toMatchObject({ code: 'COMMIT_READ_STALE' });
    await vi.advanceTimersByTimeAsync(20);
    await rejection;
    await expect(reader.read(files[1]!, true)).rejects.toMatchObject({
      code: 'COMMIT_READ_STALE',
    });

    expect(patches.mock.calls.map(([, , request]) => request.readKey)).toEqual([
      FAKE_READ_KEY,
      FAKE_READ_KEY,
    ]);
    expect(stale).toHaveBeenCalledTimes(1);
  });

  it('stops the requests nobody waits for, sent or not, and only those', async () => {
    const signals: AbortSignal[] = [];
    const fake = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const api = {
      ...fake,
      patches: (...[specId, sha, request, signal]: Parameters<CommitChangesApi['patches']>) => {
        signals.push(signal!);

        return fake.patches(specId, sha, request);
      },
    };
    const reader = createPatchReader(api, SOURCE, manifestOf(files), noStale);
    const reads = files.map((file) => reader.read(file, false));
    void reader.read(files[19]!, true);
    // The first 15 are sent, 5 wait for the window, and Load diff is alone.
    expect(signals).toHaveLength(2);

    const stopped: string[] = [];
    reader.stop(
      (path, full) => !full && (path === 'src/f3.ts' || path === 'src/f17.ts'),
      (path, full) => stopped.push(`${path}${full ? ' full' : ''}`),
    );
    await vi.advanceTimersByTimeAsync(20);

    // f3 keeps its whole request; of the waiting ones f17 alone is sent.
    expect(signals.map((signal) => signal.aborted)).toEqual([false, true, false]);
    expect(api.calls.map((call) => call.paths.length)).toEqual([15, 1, 1]);
    expect(api.calls[2]?.paths).toEqual(['src/f17.ts']);
    expect(stopped).toEqual([
      'src/f15.ts',
      'src/f16.ts',
      'src/f18.ts',
      'src/f19.ts',
      'src/f19.ts full',
    ]);
    await expect(reads[17]).resolves.toMatchObject({ path: 'src/f17.ts', state: 'patch' });
  });

  it("reads a range's patches from the range, under its pinned commits", async () => {
    const base = 'b'.repeat(40);
    const fake = createFakeCommitChangesApi({ commits: { [SHA]: manifestOf(files) } });
    const rangePatches = vi.fn<CommitChangesApi['rangePatches']>((...args) =>
      fake.rangePatches(...args),
    );
    const api: CommitChangesApi = { ...fake, rangePatches };
    const range = { kind: 'range', specId: 'spec-1', base, head: SHA } as const;
    const reader = createPatchReader(api, range, manifestOf(files), noStale);

    expect(reader.revisionOf('src/f0.ts')).toBe(`${base}..${SHA}`);
    const read = reader.read(files[0]!, false);
    await vi.advanceTimersByTimeAsync(20);

    await expect(read).resolves.toMatchObject({ path: 'src/f0.ts', state: 'patch' });
    expect(rangePatches.mock.calls.map(([specId, from, to]) => [specId, from, to])).toEqual([
      ['spec-1', base, SHA],
    ]);
  });
});
