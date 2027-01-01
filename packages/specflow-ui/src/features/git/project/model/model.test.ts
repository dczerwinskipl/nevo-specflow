import { describe, expect, it } from 'vitest';
import type { ProjectRepository } from '@nevo/specflow-contracts/specs';
import {
  branchOf,
  ciOf,
  hostOf,
  pullRequestOf,
  repositoryOf,
  worktree,
} from '../projectReads.stories-support';
import { branchFacts } from './branchFacts';
import { branchEntries, summaryOf, workOf } from './branchWork';
import { integrationCi, integrationStand } from './integration';
import { pullState } from './pullState';

const reference = { number: 7, reference: '#7', title: 'feat', url: 'https://example.invalid/7' };
const GITHUB = { id: 'github', name: 'GitHub', term: 'pull-request' } as const;

describe('what is not pushed', () => {
  it.each([
    ['nothing is ahead', { count: 0 }, 'not-merged', 'pushed'],
    ['nothing is ahead, and the host is silent', { count: 0 }, undefined, 'pushed'],
    ['not merged', { count: 3 }, 'not-merged', 'unpushed'],
    ['the host does not know', { count: 3 }, 'unknown', 'not-on-remote'],
    ['the host was not read', { count: 3 }, undefined, 'not-on-remote'],
    ['merged', { count: 3 }, 'merged', 'merged'],
    ['merged, and not counted', { unknown: true }, 'merged', 'merged'],
    ['not counted', { unknown: true }, 'not-merged', 'unknown'],
    ['at least none', { count: 0, partial: true }, 'not-merged', 'unknown'],
    ['no remote', undefined, undefined, 'no-remote'],
  ] as const)('%s', (_, count, merge, kind) => {
    expect(workOf(count, merge, merge === 'merged' ? reference : undefined).kind).toBe(kind);
  });

  it('knows a merge only of the commit the branch is at now', () => {
    const repository = repositoryOf([
      branchOf('fix/a', { ahead: 2 }),
      branchOf('fix/b', { ahead: 2 }),
    ]);
    const [a, b] = ['fix/a', 'fix/b'].map((name) =>
      repository.branches.entries.find((branch) => branch.name === name)!,
    );
    const host = hostOf(repository, {
      merges: {
        branches: [
          { name: 'fix/a', head: a!.head, state: 'merged', changeRequest: reference },
          { name: 'fix/b', head: a!.head, state: 'merged', changeRequest: reference },
        ],
      },
    });
    const kinds = new Map(
      branchEntries(repository, host).map(({ branch, work }) => [branch.name, work.kind]),
    );

    expect(b!.head).not.toBe(a!.head);
    expect(kinds.get('fix/a')).toBe('merged');
    expect(kinds.get('fix/b')).toBe('not-on-remote');
  });

  it('counts a branch deleted on the remote or never pushed, and never the integration branch', () => {
    const { entries } = repositoryOf([
      branchOf('fix/deleted', { ahead: 2, upstream: { ref: 'origin/fix/deleted', gone: true } }),
      branchOf('fix/never-pushed', { ahead: 1 }),
      branchOf('fix/pushed'),
      branchOf('fix/uncounted', { notOnRemote: { unknown: true } }),
    ]).branches;
    const repository = {
      integration: { branch: 'main' },
      branches: {
        total: entries.length,
        entries: entries.map((branch) =>
          branch.name === 'main' ? { ...branch, notOnRemote: { count: 4 } } : branch,
        ),
      },
    } satisfies Pick<ProjectRepository, 'integration' | 'branches'>;
    const summary = summaryOf(branchEntries(repository, undefined), entries.length);

    expect(summary.waiting.map(({ branch }) => branch.name).sort()).toEqual([
      'fix/deleted',
      'fix/never-pushed',
    ]);
    expect(summary).toMatchObject({
      isSomeUnmerged: false,
      mayBeMerged: true,
      uncounted: 1,
      others: 4,
    });
  });

  it('says that some may be merged also when the host knows of the others', () => {
    const repository = repositoryOf([
      branchOf('fix/a', { ahead: 2 }),
      branchOf('fix/b', { ahead: 2 }),
    ]);
    const merges = repository.branches.entries.map(({ name, head }) => ({
      name,
      head,
      state: name === 'fix/a' ? ('unknown' as const) : ('not-merged' as const),
    }));
    const host = hostOf(repository, { merges: { branches: merges } });

    expect(summaryOf(branchEntries(repository, host), 3)).toMatchObject({
      isSomeUnmerged: true,
      mayBeMerged: true,
    });
  });

  it('leads to a Specification only a branch with a worktree, and never the integration branch', () => {
    const specifications = [
      { specId: 'nevo-6', record: { slug: 'nevo-6', title: 'Kalendarz', location: 'active' } },
    ] as const;
    const { branches, integration } = repositoryOf([
      branchOf('fix/a', { worktree: worktree('fix-a') }),
      branchOf('fix/nowhere'),
      branchOf('fix/deleted', { worktree: worktree('deleted', { missing: true }) }),
    ]);
    const entries = branches.entries.map((branch) => ({
      ...branch,
      specifications: [...specifications],
    }));
    const specIds = branchEntries(
      { integration: integration!, branches: { ...branches, entries } },
      undefined,
    ).map(({ branch, specId }) => [branch.name, specId]);

    expect(Object.fromEntries(specIds)).toEqual({
      main: undefined,
      'fix/a': 'nevo-6',
      'fix/nowhere': undefined,
      'fix/deleted': undefined,
    });
  });

  it('says of a row the commits, the deleted branch and the worktree, and nothing of a pushed one', () => {
    const keys = (branch: ReturnType<typeof branchOf>, merge?: 'not-merged' | 'merged') =>
      branchFacts(
        {
          branch,
          isIntegration: false,
          work: workOf(branch.notOnRemote, merge, reference),
        },
        'origin',
      ).map(({ key }) => key.replace('git.project.fact.', ''));
    const gone = { ref: 'origin/a', gone: true } as const;
    const worktree = { name: 'x', kind: 'linked', managed: false } as const;

    expect(keys(branchOf('a', { ahead: 2, upstream: gone, worktree }), 'not-merged')).toEqual([
      'unpushed',
      'deleted',
      'worktree',
    ]);
    expect(keys(branchOf('a', { ahead: 2, upstream: gone }), 'merged')).toEqual(['merged']);
    // Made from another branch and pushed under its own name; only the other one was deleted.
    const madeFrom = { ref: 'origin/feature/b', gone: true } as const;
    expect(keys(branchOf('a', { ahead: 2, upstream: madeFrom }), 'not-merged')).toEqual([
      'unpushed',
    ]);
    expect(keys(branchOf('a', { notOnRemote: { count: 9, partial: true } }))).toEqual(['atLeast']);
    expect(keys(branchOf('a', { notOnRemote: { unknown: true } }))).toEqual(['unknown']);
    expect(keys(branchOf('a'))).toEqual([]);
  });
});

describe('the integration branch', () => {
  const level = repositoryOf([]);
  const withComparison = (behind: number, ahead: number) =>
    repositoryOf([], {
      integration: { ...level.integration!, comparison: { behind, ahead, commits: [] } },
    });

  it.each([
    ['level', level, 'level'],
    ['only behind', withComparison(2, 0), 'behind'],
    ['ahead', withComparison(0, 2), 'own-commits'],
    ['diverged', withComparison(1, 2), 'own-commits'],
    ['no remote', { ...level, remote: null }, 'apart'],
    ['no integration branch', { ...level, integration: undefined }, 'apart'],
    ['not here', { ...level, integration: { branch: 'main' } }, 'apart'],
  ])('%s', (_, repository, kind) => {
    expect(integrationStand(repository).kind).toBe(kind);
  });

  it.each([
    [ciOf('passed'), 'passed', {}],
    [ciOf('failed', 17), 'failed', { passed: 17, total: 20 }],
    [ciOf('running', 12), 'running', { passed: 12, total: 20 }],
    [ciOf('waiting', 19), 'waiting', { passed: 19, total: 20, count: 1 }],
  ] as const)('says the numbers of CI until every check passed: %o', (ci, state, values) => {
    const host = hostOf(level, {
      integration: { branch: 'main', headCommit: level.integration!.head!, ci },
    });
    const said = integrationCi(level.integration, host);

    expect(said?.state).toBe(state);
    expect(said?.text.values ?? {}).toEqual(values);
  });

  it('says nothing of CI at another commit than the one that was fetched', () => {
    const at = (headCommit: string) =>
      integrationCi(
        level.integration,
        hostOf(level, { integration: { branch: 'main', headCommit, ci: ciOf('failed', 17) } }),
      );
    const fetched = level.integration!.remote!.head;

    expect(at(fetched)?.state).toBe('failed');
    expect(at(branchOf('newer').head)).toBeUndefined();
  });

  it('says that CI is not known, and nothing where no check may ever come or of another branch', () => {
    const ci = (integration: Parameters<typeof hostOf>[1]) =>
      integrationCi(level.integration, hostOf(level, integration));
    const headCommit = level.integration!.head!;

    expect(ci({ integration: { branch: 'main', headCommit } })?.state).toBe('none');
    for (const none of ['none', 'not-started'] as const) {
      expect(
        ci({ integration: { branch: 'main', headCommit, ci: ciOf(none, 0, 0) } }),
      ).toBeUndefined();
    }

    expect(ci({ integration: { branch: 'dev', headCommit, ci: ciOf('passed') } })).toBeUndefined();
    expect(integrationCi(level.integration, undefined)).toBeUndefined();
  });
});

describe('the state of a pull request', () => {
  const passed = ciOf('passed', 4, 4, true);

  it.each([
    ['ready', {}, 'ready'],
    ['a merge the host works out', { merge: 'unknown' }, 'ci-passed'],
    ['old data', { merge: undefined }, 'ci-passed'],
    ['failed before a conflict', { ci: ciOf('failed', 1, 4), merge: 'conflict' }, 'ci-failed'],
    ['a conflict before a run', { ci: ciOf('running', 1, 4), merge: 'conflict' }, 'conflict'],
    ['another check failed', { ci: passed, othersCi: 'failed' }, 'blocked'],
    ['the host refuses', { merge: 'refused' }, 'blocked'],
    ['a check that may never end', { ci: ciOf('waiting', 3, 4), merge: 'allowed' }, 'ci-waiting'],
    ['a draft', { draft: true }, 'ci-passed'],
    ['no CI and no word of the merge', { ci: undefined, merge: undefined }, undefined],
  ] as const)('%s', (_, overrides, headline) => {
    expect(pullState(pullRequestOf(1, 'x', overrides), GITHUB).headline).toBe(headline);
  });

  it('does not call CI passed when only the required checks did', () => {
    const said = (othersCi: 'failed' | 'unfinished') =>
      pullState(pullRequestOf(1, 'x', { othersCi }), GITHUB).text.key;

    expect(said('failed')).toBe('git.project.pull.othersFailed');
    expect(said('unfinished')).toBe('git.project.pull.requiredPassed');
  });
});
