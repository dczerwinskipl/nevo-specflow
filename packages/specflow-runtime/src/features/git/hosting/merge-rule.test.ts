import type { CiSummary, MergeState } from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';

import { headlineOf, mergeStateOf, type MergeFacts } from './merge-rule';
import type { HostedCheck } from './port';

const allowed: MergeFacts = {
  headCommit: 'a'.repeat(40),
  methods: [{ method: 'squash', commitTitle: 'feat: add a page (#82)' }],
  defaultMethod: 'squash',
  commits: 5,
  via: 'merge',
  verdict: 'allowed',
  stacked: false,
  auto: false,
  conflict: false,
  changesRequested: false,
  unresolved: 0,
};
const refused: MergeFacts = { ...allowed, verdict: 'refused' };
const unknown: MergeFacts = { ...allowed, verdict: 'unknown' };

const ci = (result: CiSummary['result'], required = false): CiSummary => ({
  result,
  required,
  passed: 0,
  total: 0,
});
const optional = (...states: readonly HostedCheck['state'][]): readonly HostedCheck[] =>
  states.map((state) => ({ id: state, name: state, required: false, state }));

interface Row {
  readonly ci?: CiSummary | 'unreadable';
  readonly facts?: MergeFacts;
  readonly checks?: readonly HostedCheck[];
  readonly draft?: boolean;
  readonly state?: 'open' | 'merged' | 'closed';
}

/** What the rule says and the one text of it. */
function decide({ ci: result = ci('passed', true), facts = allowed, ...row }: Row) {
  const change = {
    state: row.state ?? 'open',
    draft: row.draft ?? false,
    base: 'main',
    ...(result === 'unreadable' ? {} : { ci: result }),
  } as const;
  const merge = mergeStateOf(
    change,
    facts,
    result === 'unreadable' ? undefined : (row.checks ?? []),
  );

  return { merge, headline: headlineOf({ ...change, ...(merge ? { merge } : {}) }) };
}

const blocked = (...blockers: MergeState['blockers']) => ({ state: 'blocked', blockers });

describe('the merge of an open change request', () => {
  it('carries what the user decides about', () => {
    expect(decide({}).merge).toEqual({
      state: 'ready',
      blockers: [],
      headCommit: 'a'.repeat(40),
      base: 'main',
      methods: [{ method: 'squash', commitTitle: 'feat: add a page (#82)' }],
      defaultMethod: 'squash',
      commits: 5,
      via: 'merge',
    });
  });

  // The rows of the table of the step, in its order.
  it.each<[string, Row, object | undefined, string]>([
    ['CI passed, nothing missing', {}, { state: 'ready' }, 'ready'],
    ['no checks at all', { ci: ci('none') }, { state: 'ready' }, 'ready'],
    ['required CI runs', { ci: ci('running', true), facts: refused }, undefined, 'ci-running'],
    ['required CI failed', { ci: ci('failed', true), facts: refused }, undefined, 'ci-failed'],
    ['required CI waits', { ci: ci('waiting', true), facts: refused }, undefined, 'ci-waiting'],
    [
      'required CI has not started',
      { ci: ci('not-started', true), facts: refused },
      undefined,
      'ci-not-started',
    ],
    [
      'required CI runs and the host still works it out',
      { ci: ci('running', true), facts: unknown },
      undefined,
      'ci-running',
    ],
    [
      'optional CI has not started',
      { ci: ci('not-started') },
      { state: 'allowed-without-ci', ci: 'unfinished', blockers: [] },
      'ci-not-started',
    ],
    [
      'optional CI runs',
      { ci: ci('running') },
      { state: 'allowed-without-ci', ci: 'unfinished', blockers: [] },
      'ci-running',
    ],
    [
      'optional CI failed',
      { ci: ci('failed') },
      { state: 'allowed-without-ci', ci: 'failed', blockers: [] },
      'ci-failed',
    ],
    [
      'required checks passed, an optional one failed',
      { checks: optional('passed', 'failed', 'running') },
      { state: 'allowed-without-ci', ci: 'failed' },
      'ci-passed',
    ],
    [
      'required checks passed, an optional one runs',
      { checks: optional('queued') },
      { state: 'allowed-without-ci', ci: 'unfinished' },
      'ci-passed',
    ],
    [
      'required checks passed, an optional one waits for a person',
      { checks: optional('waiting', 'skipped') },
      { state: 'ready' },
      'ready',
    ],
    [
      'nothing is required, and beside passed checks one waits',
      { ci: ci('waiting'), checks: optional('passed', 'waiting') },
      { state: 'allowed-without-ci', ci: 'unfinished' },
      'ci-waiting',
    ],
    [
      'nothing is required, and all that there is waits',
      { ci: ci('waiting'), checks: optional('waiting') },
      { state: 'allowed-without-ci', ci: 'unfinished' },
      'ci-waiting',
    ],
    [
      'nothing is required, one waits, and a review is missing',
      {
        ci: ci('waiting'),
        checks: optional('passed', 'waiting'),
        facts: { ...refused, review: 'without-count' },
      },
      blocked({ kind: 'review' }),
      'review',
    ],
    [
      'nothing is required, and all passed',
      { ci: ci('passed'), checks: optional('passed', 'skipped') },
      { state: 'ready' },
      'ready',
    ],
    [
      'review required',
      { facts: { ...refused, review: { given: 1, required: 2 } } },
      blocked({ kind: 'review', approvals: { given: 1, required: 2 } }),
      'review',
    ],
    [
      'the review of a code owner required',
      { facts: { ...refused, review: 'without-count' } },
      blocked({ kind: 'review' }),
      'review',
    ],
    [
      'changes requested',
      { facts: { ...refused, changesRequested: true } },
      blocked({ kind: 'changes-requested' }),
      'changes-requested',
    ],
    [
      'changes requested where the host does not ask for a review',
      { facts: { ...allowed, changesRequested: true } },
      { state: 'ready', blockers: [] },
      'ready',
    ],
    [
      'conversations have to be resolved',
      { facts: { ...refused, unresolved: 2 } },
      blocked({ kind: 'conversations', unresolved: 2 }),
      'conversations',
    ],
    [
      'conflict',
      { facts: { ...refused, conflict: true } },
      blocked({ kind: 'conflict' }),
      'conflict',
    ],
    [
      'behind, up to date required',
      { facts: { ...refused, behind: { commits: 4 } } },
      blocked({ kind: 'behind', commits: 4 }),
      'behind',
    ],
    [
      'several reasons, and required CI runs',
      {
        ci: ci('running', true),
        facts: {
          ...refused,
          unresolved: 1,
          review: { given: 0, required: 1 },
          behind: {},
          changesRequested: true,
          conflict: true,
        },
      },
      blocked(
        { kind: 'conflict' },
        { kind: 'changes-requested' },
        { kind: 'behind' },
        { kind: 'review', approvals: { given: 0, required: 1 } },
        { kind: 'conversations', unresolved: 1 },
      ),
      'conflict',
    ],
    ['a reason the host does not name', { facts: refused }, blocked({ kind: 'other' }), 'blocked'],
    [
      'blocked while optional CI failed',
      { ci: ci('failed'), facts: refused },
      blocked({ kind: 'other' }),
      'ci-failed',
    ],
    ['not worked out yet', { facts: unknown }, { state: 'checking', blockers: [] }, 'ci-passed'],
    ['draft', { draft: true, facts: refused }, blocked({ kind: 'draft' }), 'ci-passed'],
    [
      'draft in a repository without checks',
      { draft: true, ci: ci('none') },
      blocked({ kind: 'draft' }),
      'no-checks',
    ],
    [
      'the account may not merge',
      { facts: { ...allowed, notPermitted: { account: 'demo-dev' } } },
      { state: 'not-permitted', account: 'demo-dev' },
      'ci-passed',
    ],
    [
      'part of a stack',
      { facts: { ...allowed, stacked: true } },
      { state: 'stacked' },
      'ci-passed',
    ],
    [
      'in the merge queue',
      { ci: ci('running', true), facts: { ...refused, via: 'queue', queued: { position: 2 } } },
      { state: 'queued', position: 2, via: 'queue' },
      'queued',
    ],
    [
      'auto-merge set on the host',
      {
        ci: ci('running', true),
        facts: { ...refused, auto: true, review: { given: 0, required: 1 } },
      },
      { state: 'auto', blockers: [{ kind: 'review', approvals: { given: 0, required: 1 } }] },
      'ci-running',
    ],
    ['checks cannot be read', { ci: 'unreadable' }, { state: 'allowed-without-ci' }, undefined!],
    [
      'refused, checks cannot be read',
      { ci: 'unreadable', facts: refused },
      blocked({ kind: 'other' }),
      'blocked',
    ],
  ])('%s', (_, row, merge, headline) => {
    const found = decide(row);

    expect(found.headline).toBe(headline);
    if (merge === undefined) {
      expect(found.merge).toBeUndefined();
    } else {
      expect(found.merge).toMatchObject(merge);
    }
  });

  it('says nothing about CI that nobody could read', () => {
    expect(decide({ ci: 'unreadable' }).merge).not.toHaveProperty('ci');
  });

  it.each(['merged', 'closed'] as const)('has neither when it is %s', (state) => {
    expect(decide({ state })).toEqual({ merge: undefined, headline: undefined });
  });
});
