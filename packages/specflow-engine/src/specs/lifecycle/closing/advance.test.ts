import { describe, expect, it } from 'vitest';

import type { CloseStanding } from '../model';
import type { ClosingRequest, MergeBlockerKind } from './host';
import { advance } from './advance';
import { firstCheckUntil, mergeWaitsFor } from './merge-gate';
import { ClosingInMemory, Stopped } from './remote.test-support';
import { JournalMovedError } from './step';

const MINUTE = 60_000;
const TEN_MINUTES = 10 * MINUTE;
const blocked = (...blockers: MergeBlockerKind[]) => ({ state: 'blocked' as const, blockers });
const ready = { state: 'ready' as const, blockers: [] };
/** What the host says when no check came and it needs none. */
const without = {
  ci: 'not-started' as const,
  merge: { state: 'unchecked' as const, blockers: [] },
};

/** A closing whose change request is open and waits for its checks. */
async function waiting(): Promise<ClosingInMemory> {
  const closing = new ClosingInMemory();
  closing.host.opened = { ci: 'running', merge: blocked() };
  await closing.look();
  expect(closing.stage).toBe('request-waiting');

  return closing;
}

/** Its checks have passed. */
const pass = (closing: ClosingInMemory) => closing.host.change(80, { ci: 'passed', merge: ready });

const sent = (closing: ClosingInMemory, call: string) =>
  closing.writes.filter((write) => write === call).length;

describe('what an archive waits for before SpecFlow merges it', () => {
  it.each<[string, Partial<ClosingRequest>, ReturnType<typeof mergeWaitsFor>]>([
    ['passed', { ci: 'passed', merge: ready }, undefined],
    ['surely without checks', { ci: 'none', merge: ready }, undefined],
    // The host would merge all of these.
    ['running', { ci: 'running', merge: ready }, 'ci-running'],
    ['not started', { ci: 'not-started', merge: ready }, 'ci-running'],
    ['failed', { ci: 'failed', merge: ready }, 'ci-failed'],
    ['checks nobody can read', { merge: ready }, 'ci-unknown'],
    ['behind', { ci: 'passed', merge: blocked('behind') }, 'update'],
    [
      'behind, but a review is missing',
      { ci: 'passed', merge: blocked('behind', 'review') },
      'review',
    ],
    ['a conflict and a review', { ci: 'passed', merge: blocked('conflict', 'review') }, 'update'],
    ['a conflict, also when CI failed', { ci: 'failed', merge: blocked('conflict') }, 'update'],
    ['a review', { ci: 'passed', merge: blocked('review') }, 'review'],
    ['a review while CI runs', { ci: 'running', merge: blocked('conversations') }, 'review'],
    ['changes requested', { ci: 'passed', merge: blocked('changes-requested') }, 'review'],
    ['another rule', { ci: 'passed', merge: blocked('other') }, 'host-rules'],
    ['a draft', { ci: 'passed', merge: blocked('draft') }, 'host-rules'],
    ['a host that does not say', { ci: 'passed' }, 'host-rules'],
    [
      'still worked out',
      { ci: 'passed', merge: { state: 'checking', blockers: [] } },
      'ci-running',
    ],
    ['in its queue', { ci: 'passed', merge: { state: 'underway', blockers: [] } }, 'ci-running'],
    ['a state of later', { ci: 'passed', merge: { state: 'other', blockers: [] } }, 'host-rules'],
  ])('%s', (_name, request, expected) => {
    expect(mergeWaitsFor(request, { boundMerge: true }, 0)).toBe(expected);
  });

  it.each<[string, Partial<ClosingRequest>, ReturnType<typeof mergeWaitsFor>]>([
    ['no check, and none is required', without, undefined],
    // The host has not said that it requires none.
    ['no check, and a required one is missing', { ci: 'not-started' }, 'ci-silent'],
    ['no check, and "ready" alone', { ci: 'not-started', merge: ready }, 'ci-silent'],
    [
      'no check, and a host that merges it already',
      { ci: 'not-started', merge: { state: 'underway', blockers: [] } },
      'ci-running',
    ],
    ['no check, and another rule', { ci: 'not-started', merge: blocked('other') }, 'ci-silent'],
    ['no check, and a missing review', { ci: 'not-started', merge: blocked('review') }, 'review'],
    ['a check that waits', { ci: 'waiting', merge: without.merge }, 'ci-silent'],
    ['a check that runs', { ci: 'running', merge: without.merge }, 'ci-running'],
    ['checks nobody can read', { merge: without.merge }, 'ci-unknown'],
  ])('after 3 minutes: %s', (_name, request, expected) => {
    const can = { boundMerge: true };

    expect(mergeWaitsFor(request, can, 3 * MINUTE)).toBe(expected);
    expect(mergeWaitsFor(request, can, 3 * MINUTE - 1)).toBe(
      expected === undefined || expected === 'ci-silent' ? 'ci-running' : expected,
    );
  });

  it('a host that works out the merge without checks, for 3 more minutes', () => {
    const waitsFor = (ci: 'not-started' | 'waiting', quietMs: number) =>
      mergeWaitsFor(
        { ci, merge: { state: 'checking', blockers: [] } },
        { boundMerge: true },
        quietMs,
      );

    expect(waitsFor('not-started', 6 * MINUTE - 1)).toBe('ci-running');
    expect(waitsFor('not-started', 6 * MINUTE)).toBe('ci-silent');
    expect(waitsFor('waiting', 3 * MINUTE)).toBe('ci-silent');
  });

  it('somebody at a host that cannot merge one commit only', () => {
    expect(mergeWaitsFor(without, { boundMerge: false }, 3 * MINUTE)).toBe('merge-by-hand');
    expect(mergeWaitsFor({ ci: 'passed', merge: ready }, { boundMerge: false }, 0)).toBe(
      'merge-by-hand',
    );
  });
});

describe('a closing', () => {
  it('goes in one look from its start to the merged archive', async () => {
    const closing = new ClosingInMemory();
    await closing.look();

    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.archivedTimes).toBe(1);
    expect(closing.journal?.request).toMatchObject({
      changeRequest: { number: 80 },
      merged: { commit: closing.main },
    });
    expect(closing.journal?.request).not.toHaveProperty('merge');
    expect(closing.kept).toBe(closing.journal?.request?.prepared?.commit);
  });

  it('writes nothing while nothing changes', async () => {
    const closing = await waiting();
    expect(closing.standing).toEqual({ kind: 'ci-running', at: '2026-12-30T10:16:00.000Z' });
    const before = closing.writes.length;
    await closing.look({ after: MINUTE });
    expect(closing.writes).toHaveLength(before);

    pass(closing);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('goes on only with the rights of the person who closes', async () => {
    const closing = await waiting();
    pass(closing);
    closing.host.allowed = ['local:other'];
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe('not-allowed');
    expect(sent(closing, 'merge')).toBe(0);

    closing.host.allowed = undefined;
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');

    const other = new ClosingInMemory();
    other.host.allowed = [];
    await other.look();
    expect([other.stage, other.standing?.kind]).toEqual(['archive-prepared', 'not-allowed']);
    expect(sent(other, 'push')).toBe(0);
  });

  it('sees a merge by somebody else also without these rights', async () => {
    const closing = await waiting();
    closing.host.allowed = [];
    closing.host.mergeNow(80);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });
});

/** Its change request waits, `happens`, and then the checks of whatever it has pass. */
describe('while the change request waits', () => {
  const stops: readonly [string, (closing: ClosingInMemory) => void, CloseStanding['kind']][] = [
    [
      'main got another version of the Specification',
      (it) => (it.onMain = 'active-changed'),
      'specification-changed-in-main',
    ],
    [
      'main got another archive',
      (it) => (it.onMain = 'other-archive'),
      'specification-changed-in-main',
    ],
    ['somebody added a commit', (it) => it.moveBranch({ foreign: true }), 'other-changes'],
    [
      'somebody added a commit and main moved on',
      (it) => {
        it.moveBranch({ foreign: true });
        it.moveMain({ touchesSpecification: true });
      },
      'other-changes',
    ],
    ['somebody closed it', (it) => it.host.change(80, { state: 'closed' }), 'request-closed'],
    [
      'somebody pointed it elsewhere',
      (it) => it.host.change(80, { base: 'release' }),
      'other-base',
    ],
    ['the files here changed', (it) => (it.isSourceUnchanged = false), 'files-changed'],
    [
      'somebody merged it with other changes',
      (it) => {
        it.moveBranch({ foreign: true });
        it.host.mergeNow(80);
      },
      'other-changes',
    ],
  ];

  it.each(stops)('it stops when %s', async (_name, happens, kind) => {
    const closing = await waiting();
    pass(closing);
    const before = closing.writes.length;
    happens(closing);
    await closing.look({ after: MINUTE });

    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing?.kind).toBe(kind);
    expect(closing.writes.slice(before)).toEqual(['publish']);
    expect(closing.archivedTimes).toBe(0);
  });

  it('it goes on when somebody opens it again, and opens no second one', async () => {
    const closing = await waiting();
    closing.host.change(80, { state: 'closed' });
    await closing.look({ after: MINUTE });
    closing.host.change(80, { state: 'open' });
    pass(closing);
    await closing.look({ after: MINUTE });

    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.host.requestsMade).toHaveLength(1);
  });

  it('a main that moved is taken in only when the host or the Specification needs it', async () => {
    const closing = await waiting();
    const { branch } = closing;
    closing.moveMain();
    await closing.look({ after: MINUTE });
    expect(closing.branch).toBe(branch);

    closing.host.change(80, { merge: blocked('behind') });
    await closing.look({ after: MINUTE });
    expect(closing.branch).not.toBe(branch);
    expect(closing.commits.get(closing.branch!)?.parents).toEqual([branch, closing.main]);
    expect(closing.journal?.request).toMatchObject({
      prepared: { commit: closing.branch, base: closing.main },
      pushed: closing.branch,
    });
    expect(closing.kept).toBe(closing.branch);
    // The host has not looked at the new commit yet.
    expect(closing.standing?.kind).toBe('ci-running');

    const second = closing.branch;
    closing.moveMain({ touchesSpecification: true });
    await closing.look({ after: MINUTE });
    expect(closing.commits.get(closing.branch!)?.parents).toEqual([second, closing.main]);
    pass(closing);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.host.requestsMade).toHaveLength(1);
  });

  it.each(['not-started', 'waiting'] as const)(
    'checks that say nothing (%s) become a matter for somebody, and it still goes on by itself',
    async (ci) => {
      const closing = await waiting();
      closing.host.change(80, { ci, merge: ready });
      await closing.look({ after: 60 * MINUTE });
      // Only now: before it a check was running.
      expect(closing.standing?.kind).toBe('ci-running');
      await closing.look({ after: 2 * MINUTE });
      expect(closing.standing?.kind).toBe('ci-running');
      // Each look of the test reads the journal anew, as after a restart.
      await closing.look({ after: MINUTE });
      expect(closing.standing?.kind).toBe('ci-silent');
      const { length } = closing.writes;
      await closing.look({ after: MINUTE });
      expect(closing.writes).toHaveLength(length);

      closing.host.change(80, { ci: 'running' });
      await closing.look({ after: MINUTE });
      expect(closing.standing?.kind).toBe('ci-running');
      closing.host.change(80, { ci });
      await closing.look({ after: MINUTE });
      expect(closing.standing?.kind).toBe('ci-running');

      pass(closing);
      await closing.look({ after: MINUTE });
      expect(closing.stage).toBe('merge-confirmed');
      expect(closing.journal?.request).not.toHaveProperty('quiet');
    },
  );

  it('says until when it waits for a first check, as long as there is none', async () => {
    const closing = await waiting();
    const until = () => firstCheckUntil(closing.journal!);
    expect(until()).toBeUndefined();

    closing.host.change(80, { ci: 'waiting' });
    await closing.look({ after: MINUTE });
    expect(until()).toBeUndefined();
    closing.host.change(80, { ci: 'not-started' });
    await closing.look({ after: MINUTE });
    const since = Date.parse(closing.journal!.request!.quiet!.since);
    expect(until()).toBe(new Date(since + 3 * MINUTE).toISOString());

    // A millisecond before it nothing is decided.
    await closing.look({ after: 3 * MINUTE - 1 });
    expect(closing.standing?.kind).toBe('ci-running');
    await closing.look({ after: 1 });
    expect(closing.standing?.kind).toBe('ci-silent');
    expect(until()).toBeUndefined();

    closing.host.change(80, { ci: 'running' });
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe('ci-running');
    expect(until()).toBeUndefined();
  });

  it('a new commit gets its own time for the checks to start', async () => {
    const closing = await waiting();
    closing.host.change(80, { ci: 'not-started' });
    await closing.look({ after: MINUTE });
    await closing.look({ after: 3 * MINUTE });
    expect(closing.standing?.kind).toBe('ci-silent');

    closing.moveMain();
    closing.moveBranch({ withMain: true });
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe('ci-running');
    closing.host.mergeNow(80);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('a clock that is set back does not put off the word about missing checks', async () => {
    const closing = await waiting();
    closing.host.change(80, { ci: 'not-started' });
    await closing.look({ after: 24 * 60 * MINUTE });
    await closing.look({ after: -24 * 60 * MINUTE });
    expect(closing.standing?.kind).toBe('ci-running');
    await closing.look({ after: 3 * MINUTE });
    expect(closing.standing?.kind).toBe('ci-silent');
  });

  it('a commit that only took main in is accepted', async () => {
    const closing = await waiting();
    closing.moveMain();
    const updated = closing.moveBranch({ withMain: true });
    await closing.look({ after: MINUTE });
    expect(closing.journal?.request?.pushed).toBe(updated);
    expect(closing.standing?.kind).toBe('ci-running');

    // The same, and main changed the Specification before anybody looked.
    const again = closing.moveBranch({ withMain: true });
    closing.moveMain({ touchesSpecification: true });
    await closing.look({ after: MINUTE });
    expect(closing.commits.get(closing.branch!)?.parents).toEqual([again, closing.main]);
  });

  it('a merge by somebody else closes the Specification', async () => {
    const closing = await waiting();
    closing.host.mergeNow(80);
    closing.host.silence = { ok: false, reason: 'silent' };
    await closing.look({ after: MINUTE });

    expect(closing.stage).toBe('merge-confirmed');
    expect(sent(closing, 'merge')).toBe(0);
  });

  it('a silent host leaves what was known, and is not asked before it allows it', async () => {
    const closing = await waiting();
    const retryAt = new Date(closing.now + 5 * MINUTE).toISOString();
    closing.host.silence = { ok: false, reason: 'silent', retryAt };
    await closing.look({ after: MINUTE });
    expect(closing.standing).toMatchObject({ kind: 'ci-running', failedLooks: 1, retryAt });

    const { length } = closing.host.calls;
    await closing.look({ after: MINUTE, asked: true });
    expect(closing.host.calls).toHaveLength(length);

    closing.host.silence = { ok: false, reason: 'silent' };
    for (const failedLooks of [2, 3, 3]) {
      await closing.look({ after: 5 * MINUTE });
      expect(closing.standing).toEqual({
        kind: 'ci-running',
        at: '2026-12-30T10:16:00.000Z',
        failedLooks,
      });
    }

    closing.host.silence = undefined;
    await closing.look({ after: MINUTE });
    expect(closing.standing).toEqual({ kind: 'ci-running', at: '2026-12-30T10:16:00.000Z' });
  });

  it.each(['signed-out', 'no-access'] as const)('%s is said at once', async (reason) => {
    const closing = await waiting();
    closing.host.silence = { ok: false, reason };
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe(reason);
  });

  it.each(['auth', 'no-remote', 'timeout'] as const)('a fetch can fail: %s', async (reason) => {
    const closing = await waiting();
    pass(closing);
    closing.fetchFails = reason;
    await closing.look({ after: MINUTE });
    expect(closing.standing).toMatchObject(
      reason === 'timeout' ? { failedLooks: 1 } : { kind: 'not-fetched', reason },
    );
    expect(sent(closing, 'merge')).toBe(0);
  });
});

describe('a merge', () => {
  it('that the host refuses is tried again after a while or when a person asks', async () => {
    const closing = await waiting();
    pass(closing);
    closing.host.refuses.add('merge');
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing).toMatchObject({ kind: 'merge-refused', reason: 'refused' });

    await closing.look({ after: MINUTE });
    expect(sent(closing, 'merge')).toBe(1);
    await closing.look({ after: MINUTE, asked: true });
    expect(sent(closing, 'merge')).toBe(2);
    closing.host.refuses.clear();
    await closing.look({ after: TEN_MINUTES });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('that was refused does not hold back another commit', async () => {
    const closing = await waiting();
    pass(closing);
    closing.host.refuses.add('merge');
    await closing.look({ after: MINUTE });
    closing.host.refuses.clear();
    closing.moveMain();
    closing.moveBranch({ withMain: true });
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('that was refused for a reason the change request shows waits for that', async () => {
    const closing = await waiting();
    pass(closing);
    closing.host.refuses.add('merge');
    closing.before.merge = () => closing.host.change(80, { merge: blocked('review') });
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe('review');
  });

  it('is of the commit that was judged and of no later one', async () => {
    const closing = await waiting();
    pass(closing);
    closing.before.merge = () => closing.moveBranch({ foreign: true });
    await closing.look({ after: MINUTE });

    expect(closing.archivedTimes).toBe(0);
    expect(closing.host.find(80)?.state).toBe('open');
    expect(closing.standing?.kind).toBe('other-changes');
  });

  it('without an answer is looked for, and sent again only after every check', async () => {
    const closing = await waiting();
    pass(closing);
    // Nothing arrived, and nobody says so.
    closing.stop = { at: closing.writes.length + 1, when: 'before' };
    await expect(closing.look({ after: MINUTE })).rejects.toThrow(Stopped);
    closing.stop = undefined;
    expect(closing.stage).toBe('merge-initiated');

    // While it may run, "closed" and "open" say nothing.
    closing.host.change(80, { state: 'closed' });
    await closing.look({ after: 2_000 });
    expect(closing.stage).toBe('merge-initiated');
    closing.host.change(80, { state: 'open', ci: 'failed' });
    await closing.look({ after: 2_000 });
    expect(closing.stage).toBe('merge-initiated');

    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing?.kind).toBe('ci-failed');
    expect(sent(closing, 'merge')).toBe(1);
    pass(closing);
    await closing.look({ after: TEN_MINUTES });
    expect(closing.stage).toBe('merge-confirmed');
    expect(sent(closing, 'merge')).toBe(2);
  });

  it('waits for the host to know the newest commit: its checks are of another one', async () => {
    const closing = await waiting();
    const { requests } = closing.host;
    const old = closing.branch!;
    closing.moveMain();
    closing.moveBranch({ withMain: true });
    pass(closing);
    closing.host.requests = async (branch) => {
      const answer = await requests(branch);

      return answer.ok
        ? { ok: true, value: answer.value.map((request) => ({ ...request, headCommit: old })) }
        : answer;
    };

    await closing.look({ after: MINUTE });
    expect(sent(closing, 'merge')).toBe(0);

    closing.host.requests = requests;
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('that comes right after the fetch is found in the same look', async () => {
    const closing = await waiting();
    const { requests } = closing.host;
    closing.host.requests = (branch) => {
      closing.host.requests = requests;
      closing.host.mergeNow(80);

      return requests(branch);
    };

    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('that waits in the queue of the host is left there', async () => {
    const closing = await waiting();
    pass(closing);
    closing.before.merge = () =>
      closing.host.change(80, { merge: { state: 'underway', blockers: [] } });
    closing.host.merge = () => Promise.resolve({ ok: true, value: { outcome: 'unknown' } });
    await closing.look({ after: MINUTE });
    await closing.look({ after: 60 * MINUTE });
    expect(closing.stage).toBe('merge-initiated');
    closing.host.mergeNow(80);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('that the queue gave up is not sent again at once and can be cancelled', async () => {
    const closing = await waiting();
    pass(closing);
    closing.before.merge = () =>
      closing.host.change(80, { merge: { state: 'underway', blockers: [] } });
    closing.host.merge = () => Promise.resolve({ ok: true, value: { outcome: 'unknown' } });
    await closing.look({ after: MINUTE });
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-initiated');

    pass(closing);
    for (let looks = 0; looks < 3; looks += 1) {
      await closing.look({ after: MINUTE });
      expect(closing.stage).toBe('request-waiting');
      expect(closing.standing).toMatchObject({ kind: 'merge-refused', reason: 'not-confirmed' });
    }

    // The host works it out again for a moment, and that is no reason to ask at once.
    closing.host.change(80, { merge: { state: 'checking', blockers: [] } });
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe('ci-running');
    pass(closing);
    await closing.look({ after: MINUTE });
    expect(closing.standing).toMatchObject({ kind: 'merge-refused', reason: 'not-confirmed' });
    expect(sent(closing, 'merge')).toBe(1);

    await closing.look({ after: TEN_MINUTES });
    expect(sent(closing, 'merge')).toBe(2);
    await closing.look({ after: 2 * MINUTE });
    await closing.cancel();
    expect((await closing.look({ after: MINUTE })).then).toBe('cancelled');
    expect(sent(closing, 'merge')).toBe(2);
  });

  it('that the host tells of and main does not have can be cancelled in the end', async () => {
    const closing = await waiting();
    pass(closing);
    closing.before.merge = () =>
      closing.host.change(80, { state: 'merged', mergeCommit: 'f'.repeat(40) });
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-initiated');
    expect(closing.standing?.kind).toBe('merge-not-in-main');
    await expect(closing.cancel()).rejects.toMatchObject({ code: 'CLOSE_ALREADY_MERGING' });

    await closing.look({ after: TEN_MINUTES });
    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing?.kind).toBe('merge-not-in-main');
    expect((await closing.cancel()).then).toBe('cancelled');
  });

  it('into another branch is not one', async () => {
    const closing = await waiting();
    pass(closing);
    closing.before.merge = () =>
      closing.host.change(80, { state: 'merged', base: 'release', mergeCommit: 'f'.repeat(40) });
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing?.kind).toBe('other-base');
  });
});

describe('an archive for which no check comes', () => {
  /** Two of the three minutes are over. Each look reads the journal anew, as after a restart. */
  async function almost(): Promise<ClosingInMemory> {
    const closing = await waiting();
    closing.host.change(80, without);
    await closing.look({ after: MINUTE });
    await closing.look({ after: 2 * MINUTE });
    expect(closing.standing?.kind).toBe('ci-running');

    return closing;
  }

  it('is merged after 3 minutes', async () => {
    const closing = await almost();
    expect(sent(closing, 'merge')).toBe(0);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.archivedTimes).toBe(1);
  });

  it('counts only the time without any check, of one commit', async () => {
    const closing = await waiting();
    closing.host.change(80, { ci: 'waiting' });
    await closing.look({ after: MINUTE });
    closing.host.change(80, without);
    await closing.look({ after: 3 * MINUTE });
    expect(closing.standing?.kind).toBe('ci-running');

    closing.moveMain();
    closing.moveBranch({ withMain: true });
    await closing.look({ after: 3 * MINUTE });
    expect(closing.standing?.kind).toBe('ci-running');
    await closing.look({ after: 3 * MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('is not merged with anything else in it, whatever the host allows', async () => {
    const closing = await almost();
    closing.moveBranch({ foreign: true });
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe('other-changes');
    expect(sent(closing, 'merge')).toBe(0);
  });

  it('waits for a check that appears in the read right before the merge', async () => {
    const closing = await almost();
    closing.before.merge = () => closing.host.change(80, { ci: 'running', merge: ready });
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing?.kind).toBe('ci-running');
    expect(closing.journal?.request).not.toHaveProperty('refusedMerge');
    expect(closing.archivedTimes).toBe(0);

    closing.host.change(80, { ci: 'failed' });
    await closing.look({ after: 3 * MINUTE });
    expect(closing.standing?.kind).toBe('ci-failed');
  });

  it('is not merged by a read that failed, and the next one may merge it', async () => {
    const closing = await almost();
    closing.host.silence = { ok: false, reason: 'silent' };
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('request-waiting');
    closing.host.silence = undefined;
    closing.before.merge = () => {
      closing.host.silence = { ok: false, reason: 'silent' };
    };

    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing?.failedLooks).toBe(1);
    expect(closing.archivedTimes).toBe(0);

    closing.host.silence = undefined;
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('is merged once when SpecFlow stops around the merge', async () => {
    const whole = await almost();
    const from = whole.writes.length;
    await whole.look({ after: MINUTE });

    for (let at = from; at < whole.writes.length; at += 1) {
      for (const when of ['before', 'after'] as const) {
        const closing = await almost();
        closing.stop = { at, when };
        await expect(closing.look({ after: MINUTE })).rejects.toThrow(Stopped);
        closing.stop = undefined;
        // The merge that was recorded and never arrived is sent again after the wait for its end.
        await closing.look({ after: MINUTE });
        await closing.look({ after: TEN_MINUTES });
        const name = `${whole.writes[at]!} ${when}`;
        expect(closing.stage, name).toBe('merge-confirmed');
        expect(closing.archivedTimes, name).toBe(1);
      }
    }
  });
});

describe('a push or a change request', () => {
  it('that is refused says by whom, and is not repeated at every look', async () => {
    const closing = new ClosingInMemory();
    closing.pushAnswers = { kind: 'refused', by: 'pre-push-hook', detail: 'no tests' };
    await closing.look();
    expect(closing.stage).toBe('archive-prepared');
    expect(closing.standing).toMatchObject({
      kind: 'push-refused',
      reason: 'pre-push-hook',
      detail: 'no tests',
    });
    await closing.look({ after: MINUTE });
    expect(sent(closing, 'push')).toBe(1);

    closing.pushAnswers = undefined;
    closing.host.refuses.add('create');
    await closing.look({ after: MINUTE, asked: true });
    expect(closing.stage).toBe('request-initiated');
    expect(closing.standing).toMatchObject({ kind: 'request-refused', reason: 'refused' });
    await closing.look({ after: MINUTE });
    expect(sent(closing, 'create')).toBe(1);
    closing.host.refuses.clear();
    await closing.look({ after: TEN_MINUTES });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('that failed may have arrived', async () => {
    const closing = new ClosingInMemory();
    closing.pushAnswers = {
      kind: 'failed',
      failure: { kind: 'timeout', detail: 'no answer in time' },
    };
    closing.host.lost.add('create');
    closing.host.lost.add('merge');
    await closing.look();

    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.host.requestsMade).toHaveLength(1);
  });

  it('that arrived before a stop is found and not sent again', async () => {
    for (const [call, stage] of [
      ['push', 'archive-prepared'],
      ['create', 'request-initiated'],
    ] as const) {
      const closing = new ClosingInMemory();
      closing.stop = { at: call === 'push' ? 2 : 4, when: 'after' };
      await expect(closing.look()).rejects.toThrow(Stopped);
      closing.stop = undefined;
      expect([closing.writes.at(-1), closing.stage]).toEqual([call, stage]);
      await closing.look({ after: MINUTE });
      expect(closing.stage).toBe('merge-confirmed');
      expect(sent(closing, call)).toBe(1);
    }
  });

  it('that is refused does not hide a merge somebody made by hand', async () => {
    const closing = new ClosingInMemory();
    closing.host.refuses.add('create');
    await closing.look();
    expect(closing.stage).toBe('request-initiated');
    closing.mergeToMain(closing.branch!);
    closing.host.silence = { ok: false, reason: 'signed-out' };
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
  });

  it('is not sent for a closing that ended in the meantime', async () => {
    for (const held of ['before the ref', 'before the push'] as const) {
      const closing = new ClosingInMemory();
      const world = closing.world();
      const end = <T>(answer: T) => {
        closing.journal = undefined;

        return Promise.resolve(answer);
      };

      const late =
        held === 'before the ref'
          ? {
              ...world,
              repository: { ...world.repository, onMain: () => end('to-archive' as const) },
            }
          : { ...world, port: { ...world.port, mayClose: () => end(true) } };
      await expect(advance(late, closing.journal!)).rejects.toThrow(JournalMovedError);
      expect(closing.branch).toBeUndefined();
      expect(sent(closing, 'keep')).toBe(held === 'before the ref' ? 0 : 1);
    }
  });

  it('is not made on a main with another version of the Specification', async () => {
    const closing = new ClosingInMemory();
    closing.onMain = 'active-changed';
    await closing.look();
    expect(closing.standing?.kind).toBe('specification-changed-in-main');
    expect(closing.branch).toBeUndefined();
  });

  it('is not needed for an archive that main has', async () => {
    const closing = new ClosingInMemory();
    closing.moveMain({ archives: true });
    await closing.look();
    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.branch).toBeUndefined();
  });

  it('goes after a commit somebody pushed there first', async () => {
    const closing = await waiting();
    closing.host.change(80, { merge: blocked('behind') });
    closing.moveMain();
    let updated: string | undefined;
    closing.before.push = () => {
      updated = closing.moveBranch({ withMain: true });
    };

    await closing.look({ after: MINUTE });
    expect(updated).toBeDefined();
    expect(closing.stage).toBe('request-waiting');
    expect(closing.journal?.request?.pushed).toBe(updated);
  });
});

describe('a closing at a host without an API', () => {
  it('waits for a merge by hand and finds it', async () => {
    const closing = new ClosingInMemory();
    closing.host.capabilities = { changeRequests: false, boundMerge: false, mergedHeads: false };
    await closing.look();
    expect(closing.stage).toBe('request-waiting');
    expect(closing.standing?.kind).toBe('merge-by-hand');

    closing.moveMain({ touchesSpecification: true });
    await closing.look({ after: MINUTE });
    expect(closing.standing?.kind).toBe('merge-by-hand');
    expect(closing.journal?.request?.prepared?.base).toBe(closing.main);

    closing.mergeToMain(closing.branch!);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.host.calls).toEqual([]);
  });

  it('is cancelled once it surely is not merged', async () => {
    const closing = new ClosingInMemory();
    closing.host.capabilities = { changeRequests: false, boundMerge: false, mergedHeads: false };
    await closing.look();
    closing.fetchFails = 'unreachable';
    expect((await closing.cancel()).then).toBe('wait');
    expect(closing.stage).toBe('cancel-initiated');
    closing.fetchFails = undefined;
    expect((await closing.look()).then).toBe('cancelled');
    expect(closing.journal).toBeUndefined();
    expect(closing.branch).toBeDefined();
  });
});

describe('a cancelled closing', () => {
  it('ends when the host still says closed after a while', async () => {
    const closing = await waiting();
    expect((await closing.cancel()).then).toBe('wait');
    expect(closing.host.find(80)?.state).toBe('closed');
    expect(closing.journal?.request).toMatchObject({ startedBy: 'local:other' });
    expect((await closing.look({ after: 2_000 })).then).toBe('wait');
    expect((await closing.look({ after: MINUTE })).then).toBe('cancelled');
    expect([closing.journal, closing.kept]).toEqual([undefined, undefined]);
    expect(closing.branch).toBeDefined();
  });

  it('is closed after all when a merge was running', async () => {
    const closing = await waiting();
    await closing.cancel();
    closing.host.mergeNow(80);
    await closing.look({ after: 2_000 });
    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.journal?.request).not.toHaveProperty('closedAt');
  });

  it('ends also when something else was merged', async () => {
    const closing = await waiting();
    closing.moveBranch({ foreign: true });
    closing.host.mergeNow(80);
    expect((await closing.cancel()).then).toBe('cancelled');
  });

  it('ends when it was merged into another branch', async () => {
    const closing = await waiting();
    closing.host.change(80, { state: 'merged', base: 'release', mergeCommit: 'f'.repeat(40) });
    expect((await closing.cancel()).then).toBe('cancelled');
  });

  it.each([undefined, 'f'.repeat(40)])(
    'says that main does not have the merge, and ends after a while (%s)',
    async (mergeCommit) => {
      const closing = await waiting();
      closing.host.change(80, { state: 'merged', mergeCommit });
      expect((await closing.cancel()).then).toBe('wait');
      expect(closing.standing?.kind).toBe('merge-not-in-main');
      expect((await closing.look({ after: MINUTE })).then).toBe('wait');
      expect((await closing.look({ after: TEN_MINUTES })).then).toBe('cancelled');
    },
  );

  it('needs no network while nothing is on the remote', async () => {
    const closing = new ClosingInMemory();
    closing.pushAnswers = { kind: 'refused', by: 'remote', detail: '' };
    await closing.look();
    closing.fetchFails = 'unreachable';
    expect((await closing.cancel()).then).toBe('cancelled');
    expect([closing.journal, closing.kept]).toEqual([undefined, undefined]);
  });

  it('does not ask the host before it allows it', async () => {
    const closing = await waiting();
    const retryAt = new Date(closing.now + 5 * MINUTE).toISOString();
    closing.host.silence = { ok: false, reason: 'silent', retryAt };
    await closing.look({ after: MINUTE });
    closing.host.silence = undefined;
    const { length } = closing.host.calls;
    expect((await closing.cancel()).then).toBe('wait');
    expect(closing.host.calls).toHaveLength(length);
    await closing.look({ after: 5 * MINUTE });
    expect(closing.host.find(80)?.state).toBe('closed');
  });

  it('is cancelled again when somebody opens the change request again', async () => {
    const closing = await waiting();
    await closing.cancel();
    closing.host.change(80, { state: 'open' });
    await closing.look({ after: MINUTE });
    expect(closing.host.find(80)?.state).toBe('closed');
    expect((await closing.look({ after: MINUTE })).then).toBe('cancelled');
  });

  it('waits for a change request whose creation has no answer yet', async () => {
    const closing = new ClosingInMemory();
    closing.host.opened = { ci: 'running', merge: blocked() };
    closing.stop = { at: 4, when: 'before' };
    await expect(closing.look()).rejects.toThrow(Stopped);
    closing.stop = undefined;
    expect(closing.writes.at(-1)).toBe('create');
    expect((await closing.cancel()).then).toBe('wait');
    closing.host.open({ branch: closing.journal!.request!.branch, base: 'main' });
    await closing.look({ after: MINUTE });
    expect(closing.host.find(80)?.state).toBe('closed');
    expect((await closing.look({ after: MINUTE })).then).toBe('cancelled');
  });

  it('leaves nothing when it had only started', async () => {
    const closing = new ClosingInMemory();
    expect((await closing.cancel()).then).toBe('cancelled');
    expect(closing.writes).toEqual(['withdraw']);
  });

  it('is refused once the merge was asked for', async () => {
    const closing = await waiting();
    pass(closing);
    closing.stop = { at: closing.writes.length + 1, when: 'after' };
    await expect(closing.look({ after: MINUTE })).rejects.toThrow(Stopped);
    closing.stop = undefined;
    await expect(closing.cancel()).rejects.toMatchObject({ code: 'CLOSE_ALREADY_MERGING' });
    await closing.look();
    await expect(closing.cancel()).rejects.toMatchObject({ code: 'CLOSE_ALREADY_MERGING' });
  });
});

describe('a closed Specification', () => {
  const at = '2026-12-30T10:16:00.000Z';

  it('waits for the main folder and holds it only while it moves', async () => {
    const closing = new ClosingInMemory();
    closing.obstacle = { reason: 'ignored-file-in-the-way', paths: ['.env'], count: 3 };
    await closing.look();
    expect(closing.standing).toEqual({
      kind: 'main-not-level',
      reason: 'ignored-file-in-the-way',
      paths: ['.env'],
      count: 3,
      at,
    });
    const before = closing.writes.length;
    await closing.look({ after: MINUTE });
    expect(closing.writes).toHaveLength(before);

    closing.obstacle = undefined;
    closing.moveFails = 'at-once';
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.standing).toMatchObject({ reason: 'changed-meanwhile' });
    expect(closing.journal?.request).not.toHaveProperty('level');

    closing.moveFails = 'in-git';
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('merge-confirmed');
    expect(closing.standing).toMatchObject({ kind: 'main-not-level', reason: 'git-failed' });

    // Only this closing can end a move that stopped in the middle.
    closing.moveFails = 'halfway';
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('main-level-initiated');
    expect(closing.journal?.request?.level?.to).toBe(closing.main);
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('binding-rebound');
    expect(closing.journal).toMatchObject({ reboundRevision: 7 });
    expect(closing.kept).toBeUndefined();
  });

  it('names the first files that are in the way and says how many there are', async () => {
    const closing = new ClosingInMemory();
    const paths = Array.from({ length: 30 }, (_, at) => `notes-${String(at)}.txt`);
    closing.obstacle = { reason: 'dirty', paths };
    await closing.look();
    expect(closing.standing).toMatchObject({ paths: paths.slice(0, 10), count: 30 });
  });

  it('does not lose its worktree without its archive in the main folder', async () => {
    const closing = new ClosingInMemory();
    closing.obstacle = undefined;
    for (const reason of ['archive-missing', 'specification-unreadable'] as const) {
      closing.archiveProblem = reason;
      await closing.look({ after: MINUTE });
      expect(closing.standing).toMatchObject({ kind: 'main-not-level', reason });
    }

    closing.archiveProblem = undefined;
    for (const reason of ['busy', 'binding-changed'] as const) {
      closing.rebindFails = reason;
      await closing.look({ after: MINUTE });
      expect(closing.standing).toMatchObject({ kind: 'main-not-level', reason });
      expect(closing.stage).toBe('merge-confirmed');
      expect(closing.kept).toBeDefined();
    }

    // Until then only the ref keeps the archive commit.
    closing.rebindFails = undefined;
    closing.before.rebind = () => {
      expect(closing.kept).toBeDefined();
    };

    await closing.look({ after: MINUTE });
    expect([closing.stage, closing.before.rebind]).toEqual(['binding-rebound', undefined]);
  });

  it('knows of merged work only what the host says now', async () => {
    const closing = new ClosingInMemory();
    await closing.look();
    expect(closing.mergedChanges).toEqual([]);
    closing.host.silence = { ok: false, reason: 'silent' };
    await closing.look({ after: MINUTE });
    expect(closing.mergedChanges).toBe('unknown');

    const retryAt = new Date(closing.now + 5 * MINUTE).toISOString();
    closing.host.silence = { ok: false, reason: 'silent', retryAt };
    await closing.look({ after: MINUTE });
    expect(closing.standing).toMatchObject({ kind: 'main-not-level', retryAt });
    const { length } = closing.host.calls;
    await closing.look({ after: MINUTE });
    expect(closing.host.calls).toHaveLength(length);
    closing.now += 5 * MINUTE;
    closing.host.capabilities = { changeRequests: false, boundMerge: false, mergedHeads: false };
    await closing.look({ after: MINUTE });
    expect(closing.mergedChanges).toEqual([]);
  });

  it('stays one when the person who closed it loses the right', async () => {
    const closing = new ClosingInMemory();
    await closing.look();
    closing.host.allowed = [];
    closing.obstacle = undefined;
    await closing.look({ after: MINUTE });
    expect(closing.stage).toBe('binding-rebound');
  });
});

describe('the open change request of the branch itself', () => {
  const outcomeOf = ({ journal }: ClosingInMemory) => journal?.request?.branchRequest?.outcome;

  it('is closed once the archive is merged, also while the main folder waits', async () => {
    const closing = new ClosingInMemory();
    closing.proposeBranch();
    closing.host.opened = { ci: 'running', merge: blocked() };
    await closing.look();
    expect([closing.stage, closing.host.find(80)?.state]).toEqual(['request-waiting', 'open']);

    closing.host.change(81, { ci: 'passed', merge: ready });
    await closing.look({ after: MINUTE });
    expect([closing.stage, closing.host.find(80)?.state]).toEqual(['merge-confirmed', 'closed']);
    expect(closing.standing?.kind).toBe('main-not-level');

    closing.obstacle = undefined;
    await closing.look({ after: MINUTE });
    expect([closing.stage, outcomeOf(closing)]).toEqual(['binding-rebound', 'closed']);
    expect(sent(closing, 'close')).toBe(1);
  });

  it.each<[string, (closing: ClosingInMemory) => void, string, number]>([
    ['closed already', ({ host }) => host.change(80, { state: 'closed' }), 'closed', 0],
    ['merged already', ({ host }) => host.change(80, { state: 'merged' }), 'closed', 0],
    [
      'merged right before',
      (closing) => {
        closing.before.close = () => closing.host.change(80, { state: 'merged' });
      },
      'closed',
      1,
    ],
    [
      'left open with a new commit',
      (closing) => {
        closing.worked = '6'.repeat(40);
      },
      'new-commits',
      0,
    ],
    [
      'left open with a commit that came right before',
      (closing) => {
        closing.before.close = () => {
          closing.worked = '6'.repeat(40);
        };
      },
      'new-commits',
      1,
    ],
    [
      'left open when it leads to another branch now',
      ({ host }) => host.change(80, { base: 'release' }),
      'not-closed',
      0,
    ],
    [
      'left open when the host does not answer about it',
      ({ host }) => {
        host.close = () => Promise.resolve({ ok: false, reason: 'silent' });
      },
      'not-closed',
      1,
    ],
    [
      'left open when the host does not let it be closed',
      ({ host }) => {
        host.close = () => Promise.resolve({ ok: false, reason: 'no-access' });
      },
      'not-closed',
      1,
    ],
    [
      'left open without the rights of the person who closes',
      (closing) => {
        closing.before.merge = () => {
          closing.host.allowed = [];
        };
      },
      'not-closed',
      0,
    ],
    [
      'left open at a host that cannot be asked any more',
      (closing) => {
        closing.before.merge = () => {
          closing.host.capabilities = {
            changeRequests: false,
            boundMerge: false,
            mergedHeads: false,
          };
        };
      },
      'not-closed',
      0,
    ],
  ])('is %s, and the closing goes on', async (_name, happens, outcome, calls) => {
    const closing = new ClosingInMemory();
    closing.obstacle = undefined;
    closing.proposeBranch();
    happens(closing);
    await closing.look();

    expect([closing.stage, outcomeOf(closing)]).toEqual(['binding-rebound', outcome]);
    expect(sent(closing, 'close')).toBe(calls);
    expect(closing.archivedTimes).toBe(1);
  });

  it('is asked for again while the closing still waits', async () => {
    const closing = new ClosingInMemory();
    closing.proposeBranch();
    closing.host.lost.add('close');
    await closing.look();
    expect([closing.stage, outcomeOf(closing)]).toEqual(['merge-confirmed', undefined]);

    await closing.look({ after: MINUTE });
    expect(outcomeOf(closing)).toBe('closed');
    expect(sent(closing, 'close')).toBe(1);
  });

  it('stays open when the closing is cancelled', async () => {
    const closing = new ClosingInMemory();
    closing.proposeBranch();
    closing.host.opened = { ci: 'running', merge: blocked() };
    await closing.look();
    await closing.cancel();
    await closing.look({ after: MINUTE });
    expect(closing.journal).toBeUndefined();
    expect([80, 81].map((number) => closing.host.find(number)?.state)).toEqual(['open', 'closed']);
  });
});

/** The process dies at every write, before it is done and after it; then others go on. */
describe('a closing that stops anywhere', () => {
  const stories: readonly [
    string,
    (closing: ClosingInMemory) => Promise<void>,
    'binding-rebound' | undefined,
  ][] = [
    [
      'is merged once',
      async (closing) => {
        await closing.look();
      },
      'binding-rebound',
    ],
    [
      'closes the change request of the branch too',
      async (closing) => {
        closing.proposeBranch();
        await closing.look();
      },
      'binding-rebound',
    ],
    [
      'is merged once after main moved',
      async (closing) => {
        closing.host.opened = { ci: 'passed', merge: blocked('behind') };
        closing.before.create = () => closing.moveMain({ touchesSpecification: true });
        await closing.look();
        pass(closing);
        await closing.look({ after: MINUTE });
      },
      'binding-rebound',
    ],
    [
      'is cancelled',
      async (closing) => {
        closing.host.opened = { ci: 'running', merge: blocked() };
        await closing.look();
        await closing.cancel();
        await closing.look({ after: MINUTE });
      },
      undefined,
    ],
  ];

  it.each(stories)('%s', async (_name, story, end) => {
    const whole = new ClosingInMemory();
    whole.obstacle = undefined;
    await story(whole);
    expect(whole.stage).toBe(end);

    for (let at = 0; at < whole.writes.length; at += 1) {
      for (const when of ['before', 'after'] as const) {
        const closing = new ClosingInMemory();
        closing.obstacle = undefined;
        closing.stop = { at, when };
        await story(closing).catch((error: unknown) => {
          expect(error).toBeInstanceOf(Stopped);
        });
        closing.stop = undefined;
        closing.before = {};
        const name = `${whole.writes[at]!} ${String(at)} ${when}`;
        if (end === undefined) {
          // The person asks again.
          for (let looks = 0; looks < 3 && closing.journal !== undefined; looks += 1) {
            closing.now += MINUTE;
            await closing.cancel();
          }

          expect(closing.journal, name).toBeUndefined();
          expect(closing.kept, name).toBeUndefined();
          expect(closing.archivedTimes, name).toBe(0);
          expect(closing.host.find(80)?.state ?? 'closed', name).toBe('closed');
          continue;
        }

        for (let looks = 0; looks < 4 && closing.stage !== end; looks += 1) {
          const { branchRequest } = closing.journal!.request!;
          if (branchRequest === undefined && closing.host.find(80)?.state === 'open') {
            pass(closing);
          }

          await closing.look({ after: TEN_MINUTES });
        }

        expect(closing.stage, name).toBe(end);
        expect(closing.archivedTimes, name).toBe(1);
        expect(closing.kept, name).toBeUndefined();
        expect(closing.host.requestsMade, name).toHaveLength(whole.host.requestsMade.length);
        expect(closing.journal?.request?.branchRequest, name).toEqual(
          whole.journal?.request?.branchRequest,
        );
      }
    }
  });
});
