import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostingRequest } from '../port';
import {
  annotation,
  base,
  details,
  failedRun,
  HEAD,
  list,
  pull,
  run,
  status,
  suite,
} from './answers.test-support';
import { gitHubProvider } from './provider';

const NOW = Date.parse('2026-12-26T18:10:00Z');
const TOKEN = 'token-nobody-may-see';
const request: HostingRequest = {
  repository: { host: 'github.com', path: 'team/app' },
  token: TOKEN,
};
const provider = gitHubProvider(() => NOW);
const fetched = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetched.mockReset();
});

const answers = (body: object, init: ResponseInit = {}) =>
  fetched.mockImplementationOnce(() => Promise.resolve(Response.json(body, init)));

const sent = (index = 0) => {
  const [url, init] = fetched.mock.calls[index]!;

  return {
    url,
    init: init!,
    ...(JSON.parse(init!.body as string) as {
      query: string;
      variables: Record<string, unknown>;
    }),
  };
};

/** The one pull request GitHub answers, read with its checks. */
async function read(pullRequest: object, errors?: readonly object[], repository?: object) {
  answers(details(pullRequest, errors, repository));
  const result = await provider.read(request, 540, 'feature/a');
  if (!result.ok || result.value === undefined) {
    throw new Error(JSON.stringify(result));
  }

  return result.value;
}

const failureOf = async () => {
  const result = await provider.read(request, 540, 'feature/a');

  return result.ok ? undefined : result.failure;
};

describe('a pull request', () => {
  it('has the number of its commits also when nothing says whether it can be merged', async () => {
    expect((await read(pull([run('build')]))).change.commits).toBe(5);
    expect((await read(pull([], { commits: { nodes: [] } }))).change).not.toHaveProperty('commits');
  });

  it('has a link made from the configured host and its texts as plain text', async () => {
    const { change } = await read(
      pull(null, {
        title: 'feat:\n a\u202E page\u0007',
        url: 'https://evil.example.com',
        state: 'MERGED',
        closedAt: '2026-12-26T18:00:00Z',
        mergeCommit: { oid: 'c'.repeat(40) },
      }),
    );

    expect(change).toEqual({
      number: 540,
      reference: '#540',
      title: 'feat: a  page',
      url: 'https://github.com/team/app/pull/540',
      state: 'merged',
      draft: false,
      base: 'main',
      commits: 5,
      openedAt: '2026-12-26T17:00:00.000Z',
      endedAt: '2026-12-26T18:00:00.000Z',
      ci: { result: 'not-started', required: false, passed: 0, total: 0 },
      branch: 'feature/a',
      headCommit: HEAD,
      headRef: 'refs/pull/540/head',
      baseCommit: 'b'.repeat(40),
      mergeCommit: 'c'.repeat(40),
    });
  });

  it('is a failure when GitHub says that it could not give it', async () => {
    answers(details(null, [{ type: 'INTERNAL', path: ['repository', 'pullRequest', 'commits'] }]));
    expect(await failureOf()).toEqual({ kind: 'other' });
  });

  it('is not found when there is none, when a fork or another branch brings it, or without the repository', async () => {
    answers(details(null, [{ type: 'NOT_FOUND', path: ['repository', 'pullRequest'] }]));
    expect(await provider.read(request, 540, 'feature/a')).toEqual({ ok: true, value: undefined });

    answers(details(pull([], { isCrossRepository: true })));
    expect(await provider.read(request, 540, 'feature/a')).toEqual({ ok: true, value: undefined });

    answers(details(pull([], { headRefName: 'feature/b' })));
    expect(await provider.read(request, 540, 'feature/a')).toEqual({ ok: true, value: undefined });

    answers({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'] }] });
    expect(await failureOf()).toEqual({ kind: 'not-found' });
  });

  it('is a failure, not a missing repository, when an error of a part took it away', async () => {
    const without = (type: string, ...path: readonly string[]) =>
      answers({ data: { repository: null }, errors: [{ type, path: ['repository', ...path] }] });

    without('INTERNAL', 'pullRequest', 'commits');
    expect(await failureOf()).toEqual({ kind: 'other' });
    without('FORBIDDEN', 'b0');
    expect(await provider.list(request, ['feature/a'], 5)).toEqual({
      ok: false,
      failure: { kind: 'forbidden' },
    });
  });
});

describe('checks', () => {
  it('are passed when the required ones are, although a status of another service waits', async () => {
    const { change, checks } = await read(
      pull([run('build', { isRequired: true }), status('UI Review'), run('docs')], {
        baseRef: base.ruleset('build'),
      }),
    );

    expect(change.ci).toEqual({
      result: 'passed',
      required: true,
      passed: 1,
      total: 1,
      seconds: 300,
    });
    expect(checks).toEqual([
      {
        id: '1',
        name: 'build',
        group: 'CI',
        definition: '.github/workflows/ci.yml',
        required: true,
        state: 'passed',
        url: 'https://github.com/team/app/actions/runs/1/job/1',
        startedAt: '2026-12-26T18:00:00.000Z',
        endedAt: '2026-12-26T18:05:00.000Z',
      },
      {
        id: 'status:UI Review',
        name: 'UI Review',
        required: false,
        state: 'waiting',
        url: 'https://www.chromatic.com/build?appId=1',
      },
      expect.objectContaining({ name: 'docs', required: false }),
    ]);
  });

  it.each([
    ['a ruleset', base.ruleset('build', 'verify')],
    ['classic protection', base.classic(true, 'build', 'verify')],
    ['the rule without administrator rights', base.updateRule('build', 'verify')],
  ])('that did not report are expected by %s', async (_, baseRef) => {
    const queued = { status: 'QUEUED', conclusion: null, completedAt: null };
    const { change, checks } = await read(pull([run('build', queued)], { baseRef }));

    expect(change.ci).toEqual({ result: 'running', required: true, passed: 0, total: 2 });
    expect(checks).toMatchObject([
      { name: 'build', required: true, state: 'queued' },
      { id: 'expected:verify', name: 'verify', required: true, state: 'expected' },
    ]);
    // GitHub gives a queued check the time it was queued as its start.
    expect(checks![0]).not.toHaveProperty('startedAt');
  });

  it('are not expected of a pull request that ended', async () => {
    const { checks } = await read(
      pull([run('build')], { state: 'MERGED', baseRef: base.ruleset('build', 'added later') }),
    );

    expect(checks).toMatchObject([{ name: 'build', state: 'passed' }]);
  });

  it('are all counted in a repository that requires none', async () => {
    const { change } = await read(
      pull([run('build'), run('test')], { baseRef: base.classic(false, 'old rule') }),
    );

    expect(change.ci).toMatchObject({ result: 'passed', required: false, passed: 2, total: 2 });
  });

  it('are not passed between two jobs: the next one is reported when its turn comes', async () => {
    const between = (checkSuite: object, fields: object = {}) =>
      read(pull([run('build', { checkSuite, ...fields })]));
    const { change } = await between(suite('pull_request', 'ci.yml', 'QUEUED'));

    expect(change.ci).toMatchObject({ result: 'running', passed: 1, total: 1 });
    expect(change.merge).toMatchObject({ state: 'allowed-without-ci', ci: 'unfinished' });
    const required = await between(suite('pull_request', 'ci.yml', 'IN_PROGRESS'), {
      isRequired: true,
    });
    expect(required.change).toMatchObject({
      ci: { result: 'passed' },
      merge: { state: 'ready' },
      moreChecksMayCome: true,
    });
    // Its job that waits for an approval is a check too, and may wait for ever.
    const waits = await between(suite('pull_request', 'ci.yml', 'WAITING'), { isRequired: true });
    expect(waits.change).not.toHaveProperty('moreChecksMayCome');
  });

  it('that ran twice count once, by the newer run of the same workflow', async () => {
    const again = {
      databaseId: 2,
      startedAt: '2026-12-26T18:06:00Z',
      completedAt: '2026-12-26T18:07:00Z',
    };
    const other = (databaseId: number, name: string) =>
      run('title', {
        databaseId,
        checkSuite: { status: 'COMPLETED', app: { databaseId, name }, workflowRun: null },
      });
    const { checks } = await read(
      pull([
        run('title', again),
        run('title', { conclusion: 'FAILURE' }),
        other(3, 'One app'),
        other(4, 'Other app'),
      ]),
    );

    expect(checks).toMatchObject([
      { id: '2', state: 'passed', group: 'CI' },
      { id: '3', state: 'passed', group: 'One app' },
      { id: '4', state: 'passed', group: 'Other app' },
    ]);
  });

  it('of the push and of the pull request both count, and their groups tell them apart', async () => {
    const pushed = { databaseId: 1, conclusion: 'FAILURE', checkSuite: suite('push') };
    const later = { databaseId: 2, startedAt: '2026-12-26T18:06:00Z' };
    const { change, checks } = await read(
      pull([
        run('build', pushed),
        run('build', later),
        run('build', { databaseId: 3, checkSuite: suite('push', 'nightly.yml') }),
        run('lint', { databaseId: 4 }),
      ]),
    );

    expect(change.ci).toMatchObject({ result: 'failed', passed: 3, total: 4 });
    expect(checks!.map(({ name, group, state }) => [name, group, state])).toEqual([
      ['build', 'CI (ci.yml, push)', 'failed'],
      ['build', 'CI (ci.yml, pull_request)', 'passed'],
      ['build', 'CI (nightly.yml, push)', 'passed'],
      ['lint', 'CI', 'passed'],
    ]);
  });

  it.each(['.github/workflows/../../secret.yml', 'ci.yml', '.github/workflows/a/b.yml'])(
    'name no file outside the folder of the workflows: %s',
    async (path) => {
      const checkSuite = {
        status: 'COMPLETED',
        app: null,
        workflowRun: { event: 'push', file: { path } },
      };

      expect((await read(pull([run('x', { checkSuite })]))).checks![0]).not.toHaveProperty(
        'definition',
      );
    },
  );

  it.each([
    [run('x', { conclusion: 'NEUTRAL' }), 'passed'],
    [run('x', { conclusion: 'SKIPPED' }), 'skipped'],
    [run('x', { conclusion: 'TIMED_OUT' }), 'failed'],
    [run('x', { conclusion: 'A_NEW_ONE' }), 'failed'],
    [run('x', { conclusion: 'CANCELLED' }), 'cancelled'],
    [run('x', { conclusion: 'ACTION_REQUIRED' }), 'waiting'],
    [run('x', { status: 'WAITING', conclusion: null }), 'waiting'],
    [run('x', { status: 'IN_PROGRESS', conclusion: null }), 'running'],
    [run('x', { status: 'REQUESTED', conclusion: null }), 'queued'],
    [status('x', { state: 'SUCCESS' }), 'passed'],
    [status('x', { state: 'ERROR' }), 'failed'],
    [status('x', { state: 'EXPECTED' }), 'expected'],
  ])('have one of the states of SpecFlow (%#)', async (context, state) => {
    expect((await read(pull([context]))).checks).toMatchObject([{ state }]);
  });

  it('link only to https', async () => {
    const { checks } = await read(
      pull([
        run('a', { detailsUrl: 'javascript:alert(1)' }),
        status('b', { targetUrl: 'http://ci.example.com' }),
      ]),
    );

    expect(checks!.map((check) => check.url)).toEqual([undefined, undefined]);
  });

  it('are absent, not passed, when the token may not read them', async () => {
    const path = ['repository', 'pullRequest', 'commits', 'nodes', 0, 'commit'];
    const refused = [{ type: 'FORBIDDEN', path: [...path, 'statusCheckRollup'] }];

    const none = await read(pull(null), refused);
    expect(none).not.toHaveProperty('checks');
    expect(none.change).not.toHaveProperty('ci');

    const some = await read(pull([run('build'), null as unknown as object]));
    expect(some).not.toHaveProperty('checks');

    const noCommit = await read(pull([], { commits: { nodes: [null] } }), [
      { type: 'INTERNAL', path: path.slice(0, 4) },
    ]);
    expect(noCommit).not.toHaveProperty('checks');
  });

  it.each([
    ['baseRef', null],
    ['rules', { ...base.none, rules: null }],
    ['refUpdateRule', base.none],
  ])('are absent when GitHub does not say which are required (%s)', async (part, baseRef) => {
    const path = ['repository', 'pullRequest', ...(part === 'baseRef' ? [] : ['baseRef']), part];
    const { change, ...rest } = await read(pull([run('build')], { baseRef }), [
      { type: 'INTERNAL', path },
    ]);

    expect(change).not.toHaveProperty('ci');
    expect(rest).toEqual({});
  });

  it('are read without the rule only an administrator may see', async () => {
    const path = ['repository', 'pullRequest', 'baseRef', 'branchProtectionRule'];
    const { change } = await read(pull([run('build')], { baseRef: base.updateRule('build') }), [
      { type: 'FORBIDDEN', path },
    ]);

    expect(change.ci).toMatchObject({ result: 'passed', required: true });
  });

  it('are read whole when there are more than one page', async () => {
    answers(details(pull([run('one')], {}, { hasNextPage: true, endCursor: 'next' })));
    answers(details(pull([failedRun('two')])));
    const result = await provider.read(request, 540, 'feature/a');

    expect(result).toMatchObject({
      value: { change: { ci: { result: 'failed', total: 2 } }, checks: [{ name: 'one' }, {}] },
    });
    expect(sent(1).variables).toMatchObject({ number: 540, after: 'next' });
  });
});

describe('the merge', () => {
  /** One required check, passed. */
  const passed = [run('build', { isRequired: true })];
  const mergeOf = async (fields: object, repository?: object) =>
    (await read(pull(passed, fields), undefined, repository)).change.merge;
  const blocked = (baseRef: object, fields: object = {}) =>
    mergeOf({
      mergeStateStatus: 'BLOCKED',
      baseRef: { ...base.ruleset('build'), ...baseRef },
      ...fields,
    });

  it('is ready with what a decision to merge needs', async () => {
    const { change } = await read(pull(passed, { baseRef: base.ruleset('build') }));

    expect(change).toMatchObject({
      headline: 'ready',
      merge: {
        state: 'ready',
        blockers: [],
        headCommit: HEAD,
        base: 'main',
        methods: [{ method: 'squash' }],
        defaultMethod: 'squash',
        commits: 5,
        via: 'merge',
      },
    });
  });

  it.each([
    ['CLEAN', { state: 'ready' }],
    ['HAS_HOOKS', { state: 'ready' }],
    // The status of a service that waits for a person makes it UNSTABLE for ever.
    ['UNSTABLE', { state: 'ready' }],
    ['BLOCKED', { state: 'blocked', blockers: [{ kind: 'other' }] }],
    ['BEHIND', { state: 'blocked', blockers: [{ kind: 'behind' }] }],
    ['DIRTY', { state: 'blocked', blockers: [{ kind: 'conflict' }] }],
    ['UNKNOWN', { state: 'checking' }],
    ['A_NEW_ONE', { state: 'checking' }],
  ])('with the status %s of GitHub is %j', async (mergeStateStatus, merge) => {
    expect(await mergeOf({ mergeStateStatus })).toMatchObject(merge);
  });

  it('that GitHub allows is allowed also when CI has not passed', async () => {
    const optional = async (fields: object) =>
      (await read(pull([run('build', fields)], { mergeStateStatus: 'UNSTABLE' }))).change.merge;

    expect(await optional({ conclusion: 'FAILURE' })).toMatchObject({
      state: 'allowed-without-ci',
      ci: 'failed',
    });
    expect(await optional({ status: 'IN_PROGRESS', conclusion: null })).toMatchObject({
      state: 'allowed-without-ci',
      ci: 'unfinished',
    });
  });

  it('is behind where a rule asks for an up to date branch, also under BLOCKED', async () => {
    const compare = { behindBy: 4 };
    const strict = {
      rules: { nodes: [{ parameters: { strictRequiredStatusChecksPolicy: true } }] },
    };
    const classic = {
      branchProtectionRule: { requiresStatusChecks: true, requiresStrictStatusChecks: true },
    };

    for (const rule of [strict, classic]) {
      expect(await blocked({ ...rule, compare })).toMatchObject({
        blockers: [{ kind: 'behind', commits: 4 }],
      });
    }

    expect(await blocked({ compare })).toMatchObject({ blockers: [{ kind: 'other' }] });
  });

  it('waits for the approvals the rules ask for', async () => {
    const reviewDecision = 'REVIEW_REQUIRED';
    const latestOpinionatedReviews = { nodes: [{ state: 'APPROVED' }, { state: 'DISMISSED' }] };
    const fields = { reviewDecision, latestOpinionatedReviews };
    const asked = (requiredApprovingReviewCount: number) => ({
      rules: { nodes: [{ parameters: { requiredApprovingReviewCount } }] },
    });

    expect(await blocked(asked(2), fields)).toMatchObject({
      blockers: [{ kind: 'review', approvals: { given: 1, required: 2 } }],
    });
    // Enough approved: the review of a code owner is missing.
    expect((await blocked(asked(1), fields))!.blockers).toEqual([{ kind: 'review' }]);
    expect(await blocked({}, { reviewDecision: 'CHANGES_REQUESTED' })).toMatchObject({
      blockers: [{ kind: 'changes-requested' }],
    });
  });

  it('waits for conversations only where they have to be resolved', async () => {
    const reviewThreads = {
      nodes: [{ isResolved: false }, { isResolved: true }, null, { isResolved: false }],
    };
    const rule = { rules: { nodes: [{ parameters: { requiredReviewThreadResolution: true } }] } };

    expect(await blocked(rule, { reviewThreads })).toMatchObject({
      blockers: [{ kind: 'conversations', unresolved: 2 }],
    });
    expect(await blocked({}, { reviewThreads })).toMatchObject({ blockers: [{ kind: 'other' }] });
  });

  it('offers the methods the repository and every rule allow', async () => {
    const all = { squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true };
    const methods = async (nodes: readonly object[]) => {
      const merge = await mergeOf({ baseRef: { ...base.none, rules: { nodes } } }, all);

      return [merge!.defaultMethod, ...merge!.methods.map(({ method }) => method)];
    };

    expect(await methods([])).toEqual(['merge', 'squash', 'merge', 'rebase']);
    expect(await methods([{ type: 'REQUIRED_LINEAR_HISTORY' }])).toEqual([
      'squash',
      'squash',
      'rebase',
    ]);
    expect(
      await methods([
        { parameters: { allowedMergeMethods: ['REBASE', 'SQUASH'] } },
        { parameters: { allowedMergeMethods: ['REBASE', 'MERGE'] } },
      ]),
    ).toEqual(['rebase', 'rebase']);
  });

  it.each([
    [{ stack: { __typename: 'PullRequestStack' } }, { state: 'stacked' }],
    [
      { isMergeQueueEnabled: true, mergeQueueEntry: { position: 2 } },
      { state: 'queued', position: 2, via: 'queue', methods: [] },
    ],
    [{ isMergeQueueEnabled: true }, { state: 'ready', via: 'queue', methods: [] }],
    [{ autoMergeRequest: { enabledAt: '2026-12-26T18:00:00Z' } }, { state: 'auto' }],
    [{ isDraft: true, mergeStateStatus: 'DRAFT' }, { blockers: [{ kind: 'draft' }] }],
  ])('of %j is %j', async (fields, merge) => {
    expect(await mergeOf(fields)).toMatchObject(merge);
  });

  it('is not offered to an account that may only read', async () => {
    expect(await mergeOf({}, { viewerPermission: 'READ' })).toMatchObject({
      state: 'not-permitted',
      account: 'demo-dev',
    });
  });

  it('knows a repository without checks from one whose CI has not started', async () => {
    const without = { workflows: null };
    const ci = async (fields: object, errors?: readonly object[], repository: object = without) =>
      (await read(pull(null, fields), errors, repository)).change.ci!.result;
    const reported = { statusCheckRollup: { state: 'SUCCESS' } };

    expect(await ci({})).toBe('none');
    expect(await ci({}, undefined, {})).toBe('not-started');
    expect(await ci({ earlier: { nodes: [{ commit: reported }] } })).toBe('not-started');
    expect(await ci({ baseRef: { ...base.none, target: reported } })).toBe('not-started');
    expect(await ci({}, [{ type: 'FORBIDDEN', path: ['about', 'workflows'] }])).toBe('not-started');
  });

  describe('without any check', () => {
    const rules = (...types: readonly (string | null)[]) => ({
      ...base.none,
      rules: { nodes: types.map((type) => (type === null ? null : { type, parameters: {} })) },
    });
    const at = (part: string) => ['repository', 'pullRequest', 'baseRef', part];
    const without = async (fields: object, errors?: readonly object[]) =>
      (await read(pull(null, { isMergeQueueEnabled: false, ...fields }), errors)).change;

    it.each<[string, object, (readonly object[])?]>([
      ['no rules', {}],
      ['rules about other things', { baseRef: rules('PULL_REQUEST', 'DELETION') }],
      ['classic protection without checks', { baseRef: base.classic(false) }],
      [
        'protection only an administrator may read',
        { baseRef: base.updateRule() },
        [{ type: 'FORBIDDEN', path: at('branchProtectionRule') }],
      ],
    ])('needs none with %s', async (_name, fields, errors) => {
      const change = await without(fields, errors);

      expect(change).toMatchObject({ needsNoChecks: true, ci: { result: 'not-started' } });
      // A person is still told that CI has not started.
      expect(change.merge).toMatchObject({ state: 'allowed-without-ci', ci: 'unfinished' });
    });

    it.each<[string, object, (readonly object[])?]>([
      ['a run that waits for an approval', { mergeStateStatus: 'UNSTABLE' }],
      ['a merge GitHub still works out', { mergeStateStatus: 'UNKNOWN' }],
      ['a merge GitHub refuses', { mergeStateStatus: 'BLOCKED' }],
      ['a check of a ruleset', { baseRef: base.ruleset('build') }],
      ['a check of classic protection', { baseRef: base.classic(true, 'build') }],
      ['a check only the update rule names', { baseRef: base.updateRule('build') }],
      ['a merge queue', { isMergeQueueEnabled: true }],
      ['a merge queue in the rules', { baseRef: rules('MERGE_QUEUE') }],
      ['nothing about a merge queue', { isMergeQueueEnabled: null }],
      ['a required workflow', { baseRef: rules('WORKFLOWS') }],
      ['a rule of later', { baseRef: rules('PULL_REQUEST', 'SOMETHING_NEW') }],
      ['a rule that is left out', { baseRef: rules('PULL_REQUEST', null) }],
      ['more rules than a page', { baseRef: rules(...Array<string>(100).fill('DELETION')) }],
      ['no rules read', { baseRef: { ...base.none, rules: null } }],
      ['no base branch', { baseRef: null }],
      ['an error at the rules', {}, [{ type: 'INTERNAL', path: at('rules') }]],
      ['an error at the update rule', {}, [{ type: 'FORBIDDEN', path: at('refUpdateRule') }]],
      ['an error that does not say where', {}, [{ type: 'INTERNAL' }]],
      ['a failure at the protection', {}, [{ type: 'INTERNAL', path: at('branchProtectionRule') }]],
    ])('is not said to need none with %s', async (_name, fields, errors) => {
      expect(await without(fields, errors)).not.toHaveProperty('needsNoChecks');
    });

    it('is not said to need none once one is there', async () => {
      const { change } = await read(pull([status('build')], { isMergeQueueEnabled: false }));

      expect(change).not.toHaveProperty('needsNoChecks');
    });
  });

  it('keeps its checks when the branch was deleted and cannot be compared', async () => {
    const path = ['repository', 'pullRequest', 'baseRef', 'compare'];
    const { change } = await read(
      pull(passed, { state: 'MERGED', baseRef: { ...base.none, compare: null } }),
      [{ type: 'NOT_FOUND', path }],
    );

    expect(change.ci).toMatchObject({ result: 'passed' });
    expect(change).not.toHaveProperty('merge');
  });

  it('asks an own server without the stacks it does not know', async () => {
    for (const host of ['github.com', 'git.example.com']) {
      answers(details(null));
      await provider.read({ ...request, repository: { host, path: 'team/app' } }, 1, 'a');
    }

    expect([0, 1].map((index) => sent(index).query.includes('stack {'))).toEqual([true, false]);
  });
});

describe('the messages of a failed check', () => {
  const notes = async (...annotations: readonly object[]) =>
    (await read(pull([failedRun('test', ...annotations)]))).checks![0]!.notes;

  it('are the ones about files, with place and title, at most five', async () => {
    const many = Array.from({ length: 9 }, (_, index) =>
      annotation('src/a.test.ts', `AssertionError ${String(index)}`, {
        title: 'src/a.test.ts > adds > one',
      }),
    );

    const found = await notes(
      annotation('.github', 'Process completed with exit code 1.'),
      ...many,
    );
    expect(found).toHaveLength(5);
    expect(found![0]).toEqual({
      message: 'AssertionError 0',
      title: 'src/a.test.ts > adds > one',
      path: 'src/a.test.ts',
      line: 30,
    });
  });

  it('are what the job says when no file is named, and none when it says nothing', async () => {
    const nothing = [
      annotation('.github', 'Process completed with exit code 1.'),
      annotation('.github', 'command (/home/runner/app) pnpm run test exited (1)'),
      annotation('src/a.ts', 'Node 20 is deprecated.', { annotationLevel: 'WARNING' }),
    ];

    expect(await notes(...nothing)).toBeUndefined();
    expect(await notes(...nothing, annotation('.github', 'The runner lost its disk.'))).toEqual([
      { message: 'The runner lost its disk.' },
    ]);
  });

  it('are shortened, and no other state has any', async () => {
    const [note] = (await notes(annotation('src/a.ts', 'x'.repeat(9000))))!;
    expect(note!.message).toHaveLength(2000);

    const passed = run('x', { annotations: { nodes: [annotation('src/a.ts', 'old')] } });
    expect((await read(pull([passed]))).checks![0]).not.toHaveProperty('notes');
  });
});

describe('the pull requests of branches', () => {
  it('are asked for in one query, with the names as variables', async () => {
    const branches = ['feature/a', 'feature/"b") { x }'];
    answers(list([pull([run('build')]), pull([], { number: 7, isCrossRepository: true })], []));
    const result = await provider.list(request, branches, 5);

    expect(
      result.ok && [...result.value.branches].map(([name, found]) => [name, found.length]),
    ).toEqual([
      ['feature/a', 1],
      ['feature/"b") { x }', 0],
    ]);
    expect(fetched).toHaveBeenCalledOnce();
    expect(sent().variables).toEqual({
      owner: 'team',
      name: 'app',
      b0: branches[0],
      b1: branches[1],
      h0: `refs/heads/${branches[0]!}`,
      h1: `refs/heads/${branches[1]!}`,
    });
    expect(sent().query).not.toContain('feature/');
  });

  it('come with the newest commit of each branch and whether the repository has moved', async () => {
    const { data } = list([], []);
    const heads = { h0: { target: { oid: HEAD } }, h1: null };
    const at = async (nameWithOwner: string) => {
      answers({ data: { ...data, about: { ...data.about, nameWithOwner }, heads } });
      const result = await provider.list(request, ['feature/a', 'deleted'], 5);

      return result.ok && { moved: result.value.moved, heads: [...result.value.heads] };
    };

    expect(await at('Team/App')).toEqual({ moved: false, heads: [['feature/a', HEAD]] });
    expect(await at('team/renamed')).toMatchObject({ moved: true });
  });

  it('reads one with more checks than a page on its own', async () => {
    answers(list([pull([run('one')], {}, { hasNextPage: true, endCursor: 'x' })]));
    answers(details(pull([run('one'), failedRun('two')])));
    const result = await provider.list(request, ['feature/a'], 5);

    expect(result.ok && result.value.branches.get('feature/a')).toMatchObject([
      { ci: { result: 'failed', total: 2 } },
    ]);
  });

  it('keep their results when the checks or the whole of another one cannot be read', async () => {
    const body = list(
      [pull([run('build')])],
      [pull([run('build')]), pull(null, { number: 7 })],
      [null as unknown as object],
      [pull([run('one')], {}, { hasNextPage: true, endCursor: 'x' })],
    );
    const errors = [
      { type: 'FORBIDDEN', path: ['repository', 'b1', 'nodes', 1, 'commits', 'nodes', 0] },
      { type: 'INTERNAL', path: ['repository', 'b2', 'nodes', 0, 'commits'] },
    ];
    answers({ ...body, errors });
    answers({ data: 'of another shape' });
    const result = await provider.list(request, ['a', 'b', 'c', 'd'], 5);

    const results = result.ok
      ? [...result.value.branches].map(([name, found]) => [
          name,
          ...found.map(({ ci }) => ci?.result),
        ])
      : result;
    expect(results).toEqual([
      ['a', 'passed'],
      ['b', 'passed', undefined],
      ['d', undefined],
    ]);
  });
});

describe('the request', () => {
  it.each([
    ['github.com', 'https://api.github.com/graphql'],
    ['company.ghe.com', 'https://api.company.ghe.com/graphql'],
    ['git.example.com:8443', 'https://git.example.com:8443/api/graphql'],
  ])('goes to the API of %s with the token in one header', async (host, url) => {
    answers(details(null));
    await provider.read({ repository: { host, path: 'team/app' }, token: TOKEN }, 1, 'feature/a');

    const { url: asked, init } = sent();
    expect(asked).toBe(url);
    expect(init.redirect).toBe('manual');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(init.body).not.toContain(TOKEN);
  });

  it('is not sent for a path that is not a repository of GitHub', async () => {
    for (const path of ['team', 'group/team/app', 'team/app?x', 'team/..%2f']) {
      const other = { ...request, repository: { host: 'github.com', path } };
      expect(await provider.read(other, 1, 'feature/a')).toMatchObject({
        failure: { kind: 'not-found' },
      });
      expect(await provider.list(other, ['a'], 1)).toMatchObject({ ok: false });
    }

    expect(fetched).not.toHaveBeenCalled();
  });

  it.each([301, 302, 307, 308])('does not follow a redirect (%i)', async (code) => {
    answers({}, { status: code, headers: { location: 'https://evil.example.com/' } });

    expect(await failureOf()).toEqual({ kind: 'other' });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it.each([
    [401, 'auth'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [502, 'unreachable'],
    [418, 'other'],
  ])('fails with %i as %s, without a text of the host', async (code, kind) => {
    answers({ message: `Bad credentials ${TOKEN}` }, { status: code });

    expect(await failureOf()).toEqual({ kind });
  });

  it('fails without a text of the exception', async () => {
    fetched.mockRejectedValueOnce(new TypeError(`Headers.append: "Bearer ${TOKEN}" is invalid`));
    expect(await failureOf()).toEqual({ kind: 'unreachable' });

    fetched.mockRejectedValueOnce(new DOMException('The operation timed out', 'TimeoutError'));
    expect(await failureOf()).toEqual({ kind: 'timeout' });
  });

  it('refuses an answer of another shape, or one without an end', async () => {
    answers({ data: { repository: { pullRequest: { number: 'x' } } } });
    expect(await failureOf()).toEqual({ kind: 'other' });

    fetched.mockResolvedValueOnce(new Response('<html>'));
    expect(await failureOf()).toEqual({ kind: 'other' });

    let chunks = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    fetched.mockResolvedValueOnce(new Response(endless));
    expect(await failureOf()).toEqual({ kind: 'other' });
    expect(chunks).toBeLessThan(20);
  });
});

describe('the limit of GitHub', () => {
  const reset = String(NOW / 1000 + 900);

  it.each([
    [
      'its own time to wait',
      { status: 403, headers: { 'retry-after': '120' } },
      { message: 'You have exceeded a secondary rate limit.' },
      120,
    ],
    [
      'the time the points are given back',
      { status: 200, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } },
      { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] },
      900,
    ],
    [
      'a minute without a time',
      { status: 403 },
      { message: 'You have exceeded a secondary rate limit.' },
      60,
    ],
    [
      'an hour at most',
      { status: 429, headers: { 'retry-after': '999999' } },
      { message: 'x' },
      3600,
    ],
  ])('names %s', async (_, init, body, seconds) => {
    answers(body, init);

    expect(await failureOf()).toEqual({ kind: 'rate-limited', retryAt: NOW + seconds * 1000 });
  });
});
