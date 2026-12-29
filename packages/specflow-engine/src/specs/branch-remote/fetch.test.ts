import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../application';
import { ClientRead, currentClientRead, runClientRead } from '../../git/client-read';
import { openVersionControl, type VersionControl } from '../../version-control';
import type { RemoteFetchResult } from '../../version-control/remote/port';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { attemptedWithin, fetchProjectRemote } from './fetch';
import { readRemoteFetchRecord, REMOTE_STATE_RELATIVE_PATH } from './store';

vi.mock('../../version-control', () => ({ openVersionControl: vi.fn() }));
vi.mock('./store', async (importOriginal) => {
  const store = await importOriginal<typeof import('./store')>();

  return { ...store, readRemoteFetchRecord: vi.fn(store.readRemoteFetchRecord) };
});
vi.mock('../../version-control/worktrees/config', () => ({ readProjectGitPolicy: vi.fn() }));

const describeRemote = vi.fn(() =>
  Promise.resolve<{ name: string } | undefined>({ name: 'origin' }),
);
const fetch = vi.fn<() => Promise<RemoteFetchResult>>();
const offline = { kind: 'unreachable', detail: 'Could not resolve host: example.org' } as const;
let stateRoot: string;
let engine: SpecFlowEngine;

beforeEach(async () => {
  stateRoot = await realpath(await mkdtemp(join(tmpdir(), 'nevo-remote-')));
  engine = {
    context: { project: { homeRoot: '/home', gitCommonDir: '/home/.git', stateRoot } },
  } as unknown as SpecFlowEngine;
  vi.mocked(openVersionControl).mockReturnValue({
    remote: { describe: describeRemote, fetch },
  } as unknown as VersionControl);
  vi.mocked(readProjectGitPolicy).mockResolvedValue({
    policy: { enabled: true, integrationTargetBranch: 'main' },
  } as unknown as Awaited<ReturnType<typeof readProjectGitPolicy>>);
  fetch.mockReset().mockResolvedValue({ ok: true });
  vi.mocked(readRemoteFetchRecord).mockClear();
});

afterEach(() => rm(stateRoot, { recursive: true, force: true }));

describe('fetchProjectRemote', () => {
  it('keeps the time of the last successful fetch when the next one fails', async () => {
    const first = await fetchProjectRemote(engine);
    const at = first.remote === null ? undefined : first.fetch?.at;
    expect(first).toEqual({
      remote: { name: 'origin' },
      fetch: { at: expect.any(String) as string },
    });

    fetch.mockResolvedValue({ ok: false, failure: offline });
    expect(await fetchProjectRemote(engine)).toEqual({
      remote: { name: 'origin' },
      fetch: { at, failure: offline },
    });

    // The failed attempt answers a throttled request as well; one without a limit tries again.
    expect(await fetchProjectRemote(engine, { ifOlderThanSeconds: 60 })).toMatchObject({
      fetch: { at, failure: offline },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('shares a running fetch', async () => {
    let finish: (result: RemoteFetchResult) => void = () => undefined;
    fetch.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const both = Promise.all([fetchProjectRemote(engine), fetchProjectRemote(engine)]);
    // Each call reads the last fetch, then starts or joins one.
    const reads = vi.mocked(readRemoteFetchRecord).mock;
    await vi.waitFor(() => expect(reads.results).toHaveLength(2));
    await Promise.all(reads.results.map((read) => read.value as unknown));
    finish({ ok: true });
    await both;

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('goes on for the others when the client that started it leaves', async () => {
    let finish: () => void = () => undefined;
    fetch.mockImplementation(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      currentClientRead()?.throwIfLeft();

      return { ok: true };
    });
    const read = new ClientRead();
    const first = runClientRead(read, () => fetchProjectRemote(engine));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const second = fetchProjectRemote(engine);
    read.leave();
    finish();

    const fetched = { fetch: { at: expect.any(String) as string } };
    expect(await Promise.all([first, second])).toMatchObject([fetched, fetched]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('answers a caller with a time limit from the last fetch while another one still runs', async () => {
    let finish: (result: RemoteFetchResult) => void = () => undefined;
    fetch.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const running = fetchProjectRemote(engine);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    expect(await fetchProjectRemote(engine, { timeoutMs: 5 })).toEqual({
      remote: { name: 'origin' },
    });
    finish({ ok: true });
    await running;

    await fetchProjectRemote(engine, { timeoutMs: 5 });
    expect(fetch).toHaveBeenLastCalledWith('/home', { name: 'origin' }, 5);
  });

  it('starts a new fetch after the running one for a caller that needs a fresh state', async () => {
    let finish: (result: RemoteFetchResult) => void = () => undefined;
    fetch.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const running = fetchProjectRemote(engine);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const fresh = fetchProjectRemote(engine, { fresh: true });
    const second = fetchProjectRemote(engine, { fresh: true });
    finish({ ok: false, failure: offline });

    expect(await running).toMatchObject({ fetch: { failure: offline } });
    expect(await fresh).toEqual({
      remote: { name: 'origin' },
      fetch: { at: expect.any(String) as string },
    });
    // It joins no fetch that started while it waited either.
    await second;
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('treats an unreadable record as never fetched', async () => {
    await writeFile(join(stateRoot, REMOTE_STATE_RELATIVE_PATH), '{');
    await fetchProjectRemote(engine, { ifOlderThanSeconds: 3600 });

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fetches nothing without a remote, and refuses while Git is off', async () => {
    describeRemote.mockResolvedValueOnce(undefined);
    expect(await fetchProjectRemote(engine)).toEqual({ remote: null });

    vi.mocked(readProjectGitPolicy).mockResolvedValue({
      policy: { enabled: false },
    } as unknown as Awaited<ReturnType<typeof readProjectGitPolicy>>);
    await expect(fetchProjectRemote(engine)).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_GIT_OFF',
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('attemptedWithin', () => {
  const now = Date.parse('2026-12-26T12:00:00.000Z');
  const at = (attemptedAt: string) => ({ remote: 'origin', attemptedAt });

  it.each([
    ['no limit', at('2026-12-26T12:00:00.000Z'), undefined, false],
    ['no attempt', undefined, 60, false],
    ['a recent attempt', at('2026-12-26T11:59:01.000Z'), 60, true],
    ['an old attempt', at('2026-12-26T11:59:00.000Z'), 60, false],
    ['a clock that was set back', at('2026-12-26T12:00:01.000Z'), 60, false],
    ['an unreadable time', at('yesterday'), 60, false],
  ])('%s', (_name, record, seconds, recent) => {
    expect(attemptedWithin(record, seconds, now)).toBe(recent);
  });
});
