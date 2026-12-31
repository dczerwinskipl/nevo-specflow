import { ClientRead, currentClientRead, runClientRead } from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import type { GitHostingProvider, HostedChangeRequest, HostedList } from './port';
import { createHostingReads, type HostingReadsOptions } from './reads';
import { HOSTING_PROVIDERS } from './registry';

const START = Date.parse('2026-12-26T12:00:00Z');
const change = (branch: string, number = 1): HostedChangeRequest => ({
  number,
  reference: `#${String(number)}`,
  title: 'A title',
  url: 'https://github.com/team/app/pull/1',
  state: 'open',
  draft: false,
  base: 'main',
  openedAt: '2026-12-26T10:00:00.000Z',
  branch,
  headCommit: 'a'.repeat(40),
  baseCommit: 'b'.repeat(40),
});

const listed = (
  ...branches: readonly (readonly [string, readonly HostedChangeRequest[]])[]
): HostedList => ({
  fork: false,
  moved: false,
  branches: new Map(branches),
  heads: new Map(),
});

function setUp(options: HostingReadsOptions = {}) {
  let time = START;
  const list = vi.fn<GitHostingProvider['list']>((_, branches) =>
    Promise.resolve({
      ok: true,
      value: listed(...branches.map((name) => [name, [change(name)]] as const)),
    }),
  );
  const read = vi.fn<GitHostingProvider['read']>(() =>
    Promise.resolve({ ok: true, value: undefined }),
  );
  const squashMessage = vi.fn<GitHostingProvider['squashMessage']>();
  const project = vi.fn<GitHostingProvider['project']>(() =>
    Promise.resolve({ ok: true, value: { changes: [], more: false, fork: false } }),
  );
  const merged = vi.fn<GitHostingProvider['merged']>((_, branches) =>
    Promise.resolve({
      ok: true,
      value: new Map(branches.map((name) => [name, { changes: [], more: false }])),
    }),
  );
  const provider: GitHostingProvider = {
    ...HOSTING_PROVIDERS[0]!,
    list,
    read,
    squashMessage,
    project,
    merged,
  };

  return {
    squashMessage,
    list,
    read,
    project,
    merged,
    target: { provider, repository: { host: 'github.com', path: 'team/app' }, settings: {} },
    pass: (seconds: number) => {
      time += seconds * 1000;
    },
    reads: createHostingReads({
      now: () => time,
      credential: () => Promise.resolve({ kind: 'program', token: 'token' }),
      ...options,
    }),
  };
}

const failing = (failure: { kind: 'unreachable' | 'auth' | 'rate-limited'; retryAt?: number }) =>
  ({ ok: false, failure }) as const;

describe('the text of a squash commit', () => {
  it('is read each time, and an older one does not stand in for a failure', async () => {
    const { reads, target, squashMessage } = setUp();
    const value = { headCommit: 'a'.repeat(40), commitTitle: 'A title (#1)', commitBody: '' };
    squashMessage.mockResolvedValueOnce({ ok: true, value });
    expect(await reads.squashMessage(target, 1, 'a')).toEqual({
      value,
      readAt: '2026-12-26T12:00:00.000Z',
    });
    squashMessage.mockResolvedValueOnce(failing({ kind: 'unreachable' }));
    expect(await reads.squashMessage(target, 1, 'a')).toEqual({ failure: { kind: 'unreachable' } });
  });

  it('ends the short time of details with another commit', async () => {
    const { reads, target, read, squashMessage } = setUp();
    const text = (headCommit: string) => ({
      ok: true as const,
      value: { headCommit, commitTitle: 'A title (#1)', commitBody: '' },
    });
    read.mockResolvedValue({ ok: true, value: { change: change('a') } });
    await reads.details(target, 1, 'a');
    squashMessage.mockResolvedValueOnce(text('a'.repeat(40)));
    await reads.squashMessage(target, 1, 'a');
    await reads.details(target, 1, 'a');
    expect(read).toHaveBeenCalledOnce();

    squashMessage.mockResolvedValueOnce(text('c'.repeat(40)));
    await reads.squashMessage(target, 1, 'a');
    await reads.details(target, 1, 'a');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not let a read of the details that runs meanwhile stand for the new commit', async () => {
    const { reads, target, read, squashMessage } = setUp();
    const newer = { ...change('a'), headCommit: 'c'.repeat(40) };
    const sent = Promise.withResolvers<Awaited<ReturnType<GitHostingProvider['read']>>>();
    read.mockReturnValueOnce(sent.promise);
    read.mockResolvedValueOnce({ ok: true, value: { change: newer } });
    const running = reads.details(target, 1, 'a');
    squashMessage.mockResolvedValueOnce({
      ok: true,
      value: { headCommit: newer.headCommit, commitTitle: 'A title (#1)', commitBody: '' },
    });
    await reads.squashMessage(target, 1, 'a');
    expect(await reads.details(target, 1, 'a')).toMatchObject({ value: { change: newer } });

    sent.resolve({ ok: true, value: { change: change('a') } });
    expect(await running).toMatchObject({ value: { change: change('a') } });
    expect(await reads.details(target, 1, 'a')).toMatchObject({ value: { change: newer } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('is read to its end when the client leaves, and what it tells is kept', async () => {
    const { reads, target, read, squashMessage } = setUp({
      credential: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        currentClientRead()?.throwIfLeft();

        return { kind: 'program', token: 'token' };
      },
    });
    const details = { ok: true as const, value: { change: change('a') } };
    read.mockResolvedValue(details);
    await reads.details(target, 1, 'a');
    const left = async (answer: Awaited<ReturnType<GitHostingProvider['squashMessage']>>) => {
      squashMessage.mockResolvedValueOnce(answer);
      const client = new ClientRead();
      const reading = runClientRead(client, () => reads.squashMessage(target, 1, 'a'));
      client.leave();
      await reading;
      expect(client.host).toMatchObject({ count: 1, running: 0 });
      await reads.details(target, 1, 'a');
    };

    const text = (headCommit: string) => ({ headCommit, commitTitle: 'A title', commitBody: '' });

    // The details stay after a failure and after a text of the commit they have.
    await left(failing({ kind: 'unreachable' }));
    await left({ ok: true, value: text('a'.repeat(40)) });
    expect(read).toHaveBeenCalledOnce();

    await left({ ok: true, value: text('c'.repeat(40)) });
    expect(read).toHaveBeenCalledTimes(2);

    await left(failing({ kind: 'rate-limited', retryAt: START + 60_000 }));
    expect(await reads.ofBranch(target, 'a')).toMatchObject({ failure: { kind: 'rate-limited' } });
  });

  it('is given when the host says to wait, and then nothing is sent', async () => {
    const { reads, target, squashMessage, list, pass } = setUp();
    const value = {
      headCommit: 'a'.repeat(40),
      commitTitle: 'A title (#1)',
      commitBody: '',
      authorsIncomplete: true,
    } as const;
    squashMessage.mockResolvedValueOnce({ ok: true, value, retryAt: START + 60_000 });
    expect(await reads.squashMessage(target, 1, 'a')).toMatchObject({ value });
    expect(await reads.ofBranch(target, 'a')).toEqual({
      failure: { kind: 'rate-limited', retryAt: '2026-12-26T12:01:00.000Z' },
    });
    expect(list).not.toHaveBeenCalled();
    pass(61);
    expect(await reads.ofBranch(target, 'a')).toHaveProperty('value');
  });
});

describe('the reads of a project', () => {
  it('are each one request in a minute, for every client and in any order of the branches', async () => {
    const { reads, target, project, merged, pass } = setUp();
    const all = () =>
      Promise.all([
        reads.project(target, 'main'),
        reads.project(target, 'main'),
        reads.merged(target, ['b', 'a', 'b']),
        reads.merged(target, ['a', 'b']),
      ]);
    const [open, , of] = await all();
    pass(59);
    await all();

    expect(open).toEqual({
      value: { changes: [], more: false, fork: false },
      readAt: '2026-12-26T12:00:00.000Z',
    });
    expect([...of.value!.keys()]).toEqual(['a', 'b']);
    expect(project).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      integration: 'main',
      limit: 200,
    });
    expect(merged).toHaveBeenCalledExactlyOnceWith(expect.anything(), ['a', 'b'], 5);

    // As after a fetch that moved the integration branch.
    reads.expire();
    await all();
    expect([project, merged].map(({ mock }) => mock.calls.length)).toEqual([2, 2]);
  });

  it('say how to sign in, and send nothing', async () => {
    const { reads, target, project, merged } = setUp({
      credential: () => Promise.resolve({ kind: 'program' }),
    });
    const failure = {
      kind: 'no-credentials',
      signIn: { command: 'gh auth login --hostname github.com' },
    };

    expect(await reads.project(target, 'main')).toEqual({ failure });
    expect(await reads.merged(target, ['a'])).toEqual({ failure });
    expect(project).not.toHaveBeenCalled();
    expect(merged).not.toHaveBeenCalled();
  });

  it('keep what is known without a network, and send nothing to a host that said to wait', async () => {
    const { reads, target, project, merged, pass } = setUp();
    const known = await reads.project(target, 'main');
    pass(60);
    project.mockResolvedValueOnce(failing({ kind: 'unreachable' }));
    expect(await reads.project(target, 'main')).toEqual({
      ...known,
      failure: { kind: 'unreachable' },
    });

    pass(3);
    project.mockResolvedValueOnce(failing({ kind: 'rate-limited', retryAt: START + 120_000 }));
    const failure = { kind: 'rate-limited', retryAt: '2026-12-26T12:02:00.000Z' };
    expect(await reads.project(target, 'main')).toEqual({ ...known, failure });
    expect(await reads.merged(target, ['a'])).toEqual({ failure });
    expect(await reads.ofBranch(target, 'a')).toEqual({ failure });
    expect(merged).not.toHaveBeenCalled();
  });

  it('keep what is merged when a branch is new and the host is not reached', async () => {
    const credential = vi
      .fn<NonNullable<HostingReadsOptions['credential']>>()
      .mockResolvedValue({ kind: 'program', token: 'token' });
    const { reads, target, merged, pass } = setUp({ credential });
    const fact = { changes: [{ ...change('a'), base: 'main' }], more: false };
    merged.mockResolvedValueOnce({
      ok: true,
      value: new Map([
        ['a', fact],
        ['old', { changes: [], more: false }],
      ]),
    });
    await reads.merged(target, ['a', 'old']);
    pass(20);
    const failure = { kind: 'unreachable' } as const;
    merged.mockResolvedValue(failing(failure));

    // Of `new` nothing is known, and `old` was not asked about.
    const answer = await reads.merged(target, ['a', 'new']);
    expect(answer).toEqual({
      value: new Map([['a', fact]]),
      readAt: '2026-12-26T12:00:00.000Z',
      failure,
    });

    const other = { ...target, repository: { host: 'github.com', path: 'team/b' } };
    expect(await reads.merged(other, ['a', 'new'])).toEqual({ failure });

    credential.mockResolvedValue({ kind: 'program' });
    expect(await reads.merged(target, ['a', 'newer'])).toMatchObject({
      value: new Map([['a', fact]]),
      readAt: '2026-12-26T12:00:00.000Z',
      failure: { kind: 'no-credentials' },
    });
  });
});

describe('reads of the Git host', () => {
  it('sends a request to its end for the others when the client that asked first leaves', async () => {
    const { reads, target, list } = setUp({
      credential: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        currentClientRead()?.throwIfLeft();

        return { kind: 'program', token: 'token' };
      },
    });
    const read = new ClientRead();
    const first = runClientRead(read, () => reads.ofBranch(target, 'feat/a'));
    const second = reads.ofBranch(target, 'feat/a');
    read.leave();

    expect(await second).toMatchObject({ value: { changes: [{ number: 1 }] } });
    expect(await first).toEqual(await second);
    expect(await reads.ofBranch(target, 'feat/a')).toEqual(await second);
    expect(list).toHaveBeenCalledTimes(1);
    expect(read.host).toMatchObject({ count: 1, running: 0 });
  });

  it('are shared while they run and given again for 15 seconds', async () => {
    const { reads, target, list, pass } = setUp();

    const both = await Promise.all([reads.ofBranch(target, 'a'), reads.ofBranch(target, 'a')]);
    pass(14);
    const later = await reads.ofBranch(target, 'a');
    expect(both).toEqual([later, later]);
    expect(later).toEqual({
      value: { changes: [change('a')], fork: false },
      readAt: '2026-12-26T12:00:00.000Z',
    });
    expect(list).toHaveBeenCalledOnce();

    pass(1);
    expect(await reads.ofBranch(target, 'a')).toMatchObject({ readAt: '2026-12-26T12:00:15.000Z' });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('are kept apart by branch and by repository', async () => {
    const { reads, target, list } = setUp();
    await reads.ofBranch(target, 'a');
    await reads.ofBranch(target, 'b');
    await reads.ofBranch({ ...target, repository: { host: 'github.com', path: 'team/b' } }, 'a');

    expect(list).toHaveBeenCalledTimes(3);
  });

  it('ask about all branches of the overview once in a minute, in any order', async () => {
    const { reads, target, list, pass } = setUp();
    await reads.current(target, ['b', 'a', 'b']);
    pass(59);
    const { value } = await reads.current(target, ['a', 'b']);

    expect([...value!.keys()]).toEqual(['a', 'b']);
    expect(list).toHaveBeenCalledExactlyOnceWith(expect.anything(), ['a', 'b'], 3);
  });

  it('name of each branch the open one, also when a newer one is merged, else the newest', async () => {
    const { reads, target, list } = setUp();
    const merged = (branch: string, number: number) =>
      ({ ...change(branch, number), state: 'merged' }) as const;
    list.mockResolvedValue({
      ok: true,
      value: listed(
        ['a', [merged('a', 9), change('a', 7), merged('a', 5)]],
        ['b', [merged('b', 8), merged('b', 6)]],
        ['c', []],
      ),
    });

    const { value } = await reads.current(target, ['a', 'b', 'c']);
    expect([...value!].map(([branch, { number }]) => [branch, number])).toEqual([
      ['a', 7],
      ['b', 8],
    ]);
  });

  it('keep the last answer when a newer read fails, and try again after 3 seconds', async () => {
    const { reads, target, list, pass } = setUp();
    await reads.ofBranch(target, 'a');
    pass(20);
    list.mockResolvedValueOnce(failing({ kind: 'unreachable' }));

    expect(await reads.ofBranch(target, 'a')).toEqual({
      value: { changes: [change('a')], fork: false },
      readAt: '2026-12-26T12:00:00.000Z',
      failure: { kind: 'unreachable' },
    });
    pass(2);
    expect(await reads.ofBranch(target, 'a')).toHaveProperty('failure');
    expect(list).toHaveBeenCalledTimes(2);
    pass(1);
    expect(await reads.ofBranch(target, 'a')).toEqual({
      value: { changes: [change('a')], fork: false },
      readAt: '2026-12-26T12:00:23.000Z',
    });
  });

  it('are sent at once for a decision, and after they expired, keeping what is known', async () => {
    const { reads, target, list } = setUp();
    expect(reads.lastOfBranch(target, 'a')).toBeUndefined();
    const first = await reads.ofBranch(target, 'a');
    await reads.ofBranch(target, 'a', { fresh: true });
    expect(list).toHaveBeenCalledTimes(2);

    reads.expire();
    expect(reads.lastOfBranch(target, 'a')).toEqual({ ...first, expired: true });
    list.mockResolvedValueOnce(failing({ kind: 'unreachable' }));
    expect(await reads.ofBranch(target, 'a')).toEqual({
      ...first,
      failure: { kind: 'unreachable' },
    });
    expect(list).toHaveBeenCalledTimes(3);
    expect(reads.lastOfBranch(target, 'a')).not.toHaveProperty('expired');
  });

  it('that were sent before they expired replace no later answer', async () => {
    const { reads, target, list } = setUp();
    const late = Promise.withResolvers<Awaited<ReturnType<GitHostingProvider['list']>>>();
    list.mockReturnValueOnce(late.promise);
    const before = reads.ofBranch(target, 'a');
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());

    const after = await reads.ofBranch(target, 'a', { fresh: true });
    late.resolve({ ok: true, value: listed(['a', []]) });

    expect((await before).value?.changes).toEqual([]);
    expect(reads.lastOfBranch(target, 'a')).toEqual(after);
    expect(await reads.ofBranch(target, 'a')).toEqual(after);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('send nothing to a host that said to wait, whatever is asked', async () => {
    const { reads, target, list, read, pass } = setUp();
    list.mockResolvedValueOnce(failing({ kind: 'rate-limited', retryAt: START + 60_000 }));
    const failure = { kind: 'rate-limited', retryAt: '2026-12-26T12:01:00.000Z' };

    expect(await reads.ofBranch(target, 'a')).toEqual({ failure });
    pass(59);
    expect(await reads.ofBranch(target, 'a')).toEqual({ failure });
    expect(await reads.details(target, 1, 'a')).toEqual({ failure });
    expect(list).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();

    pass(1);
    expect(await reads.ofBranch(target, 'a')).not.toHaveProperty('failure');
  });

  it('say how to sign in without a token, sending nothing, and with one the host refuses', async () => {
    const credential = vi
      .fn<NonNullable<HostingReadsOptions['credential']>>()
      .mockResolvedValueOnce({ kind: 'program' })
      .mockResolvedValueOnce({ kind: 'variable', variable: 'MY_TOKEN' })
      .mockResolvedValue({ kind: 'program', token: 'token' });
    const { reads, target, list, pass } = setUp({ credential });
    const signIn = { command: 'gh auth login --hostname github.com' };

    expect(await reads.ofBranch(target, 'a')).toEqual({
      failure: { kind: 'no-credentials', signIn },
    });
    expect(await reads.ofBranch(target, 'a')).toEqual({
      failure: { kind: 'no-credentials', signIn: { variable: 'MY_TOKEN' } },
    });
    expect(list).not.toHaveBeenCalled();

    list.mockResolvedValueOnce(failing({ kind: 'auth' }));
    expect(await reads.ofBranch(target, 'a')).toEqual({ failure: { kind: 'auth', signIn } });
    pass(3);
    expect(await reads.ofBranch(target, 'a')).toHaveProperty('value');
  });

  it('tell "there is none" from "nothing was read"', async () => {
    const { reads, target } = setUp();

    expect(await reads.details(target, 7, 'a')).toEqual({ readAt: '2026-12-26T12:00:00.000Z' });
  });

  it('fail for a branch the host could not read, which the overview leaves out', async () => {
    const { reads, target, list } = setUp();
    list.mockResolvedValue({ ok: true, value: listed(['b', [change('b')]]) });

    expect(await reads.ofBranch(target, 'a')).toEqual({ failure: { kind: 'other' } });
    const { value } = await reads.current(target, ['a', 'b']);
    expect([...value!.keys()]).toEqual(['b']);
  });

  it('forget the oldest answers', async () => {
    const { reads, target, list } = setUp();
    for (let index = 0; index <= 200; index += 1) {
      await reads.ofBranch(target, String(index));
    }

    list.mockClear();
    await reads.ofBranch(target, '200');
    expect(list).not.toHaveBeenCalled();
    await reads.ofBranch(target, '0');
    expect(list).toHaveBeenCalledOnce();
  });
});
