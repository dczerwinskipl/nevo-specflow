import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import type { ResolvedProjectHome } from '../../../project/home/home';
import { closeClaims } from '../claim-source';
import {
  MAIN_FOLDER,
  requestJournal,
  requestParts,
  type RequestStage,
} from '../closing/request-journal.test-support';
import { isCloseEffective, isLevelPending, type CloseJournal, type CloseStage } from '../model';
import { isCloseJournal } from './codec';

const context = {
  project: {
    projectId: '11111111-1111-4111-8111-111111111111',
    gitInstanceId: '22222222-2222-4222-8222-222222222222',
    stateRoot: '/work/shop/.nevo/local/state',
  },
} as ResolvedProjectHome;
const stages = Object.keys(requestParts) as RequestStage[];
const journalIn = (stage: RequestStage): CloseJournal => requestJournal(context.project, stage);
const isValid = (journal: unknown): boolean =>
  isCloseJournal(context, journal, (journal as CloseJournal).plan.operationId);

/** With `change` in its `request`; an `undefined` value takes a part out. */
const changed = (stage: RequestStage, change: object): unknown => {
  const journal = journalIn(stage);

  return { ...journal, request: { ...journal.request, ...change } };
};

const earlier = (await readFile(new URL('./earlier-journals.ndjson', import.meta.url), 'utf8'))
  .trim()
  .split('\n')
  .map((line) => (JSON.parse(line) as { readonly journal: CloseJournal }).journal)
  // Its scratch folder is compared with the folder of the project.
  .filter(({ scratch }) => scratch === undefined);

describe('the journal of a Close through a change request', () => {
  it.each(stages)('is valid in %s, also after it was stored', (stage) => {
    expect(isValid(JSON.parse(JSON.stringify(journalIn(stage))))).toBe(true);
  });

  it.each(stages)('has in %s exactly what is written before its outside call', (stage) => {
    const optional: Partial<Record<RequestStage, readonly string[]>> = {
      'archive-prepared': ['pushed', 'changeRequest'],
      'request-waiting': ['changeRequest'],
      'cancel-initiated': ['pushed', 'changeRequest', 'closedAt'],
    };
    const afterMerge = ['pushed', 'changeRequest'];
    const all = {
      ...requestParts['main-level-initiated'],
      ...requestParts['merge-initiated'],
      ...requestParts['cancel-initiated'],
    };
    const has: Record<string, unknown> = requestParts[stage];
    const free = optional[stage] ?? (isCloseEffective(stage) ? afterMerge : []);

    for (const [part, value] of Object.entries(all)) {
      const other = changed(stage, { [part]: has[part] === undefined ? value : undefined });
      expect(isValid(other), part).toBe(free.includes(part));
    }
  });

  it.each<[string, { readonly plan?: object } & Partial<Record<keyof CloseJournal, unknown>>]>([
    ['without via', { plan: { via: undefined } }],
    ['with another via', { plan: { via: 'merge-request' } }],
    ['without its request', { request: undefined }],
    ['with a target, which would hold the main folder', { plan: { target: 'source' } }],
    ['archive only', { plan: { integrateToTargetBranch: false } }],
    ['into its own branch', { plan: { targetBranch: 'feature/nevo-12-Checkout' } }],
    ['with Git off', { plan: { gitOff: true } }],
    ['with the evidence of an archive commit here', { archive: {} }],
    ['with the evidence of a merge here', { integration: {} }],
    ['without a decision about the files of its worktree', { cleanup: undefined }],
    ['with an outcome before its end', { outcome: 'integrated-and-removed' }],
  ])('is refused %s', (_name, { plan, ...top }) => {
    const journal = journalIn('request-waiting');
    const target = plan && 'target' in plan ? { target: journal.plan.source } : {};

    expect(isValid({ ...journal, ...top, plan: { ...journal.plan, ...plan, ...target } })).toBe(
      false,
    );
  });

  it.each([
    ['a branch that is not its own', { branch: 'main' }],
    ['the branch of another Close', { branch: 'specflow/archive-nevo-12-00000000' }],
    ['a branch Git reads as something else', { branch: 'specflow/archive-..-c7a4b0de' }],
    ['a short commit', { pushed: '3333333' }],
    ['no files', { activeFiles: [] }],
    [
      'a file outside the Specification',
      {
        activeFiles: [{ relativePath: 'src/app.ts', sha256: 'a'.repeat(64) }],
      },
    ],
    ['a link that is none', { changeRequest: { number: 81, url: 'javascript:alert(1)' } }],
    ['a time that is none', { startedAt: 'yesterday' }],
    ['nobody who closes', { startedBy: '' }],
  ])('is refused with %s', (_name, change) => {
    expect(isValid(changed('request-waiting', change))).toBe(false);
  });

  it('may know an open change request of the branch, in every stage', () => {
    const open = {
      number: 80,
      url: 'https://github.example/acme/shop/pull/80',
      headCommit: '5'.repeat(40),
    };
    for (const stage of stages) {
      expect(isValid(changed(stage, { branchRequest: open })), stage).toBe(true);
    }

    for (const change of [{ headCommit: undefined }, { url: 'pull/80' }, { outcome: 'merged' }]) {
      expect(isValid(changed('completed', { branchRequest: { ...open, ...change } }))).toBe(false);
    }
  });

  it('is refused when it merges another commit than the one it pushed', () => {
    const merge = { headCommit: '9'.repeat(40), startedAt: '2026-12-30T10:16:00.000Z' };

    expect(isValid(changed('merge-initiated', { merge }))).toBe(false);
  });

  it('keeps every journal readable when what it waits for is not known here', () => {
    const at = '2026-12-30T10:16:00.000Z';

    expect(isValid(changed('request-waiting', { standing: { kind: 'ci-running', at } }))).toBe(
      true,
    );
    expect(isValid(changed('request-waiting', { standing: { kind: 'of-later', at } }))).toBe(true);
    expect(isValid(changed('request-waiting', { standing: { kind: 'ci-running' } }))).toBe(false);
  });

  it('remembers the merge that did not happen, with its commit and time', () => {
    const refusedMerge = {
      headCommit: '3'.repeat(40),
      at: '2026-12-30T10:16:00.000Z',
      reason: 'not-confirmed',
    };

    expect(isValid(changed('request-waiting', { refusedMerge }))).toBe(true);
    for (const wrong of [{ headCommit: 'main' }, { at: 'now' }, { reason: undefined }]) {
      expect(
        isValid(changed('request-waiting', { refusedMerge: { ...refusedMerge, ...wrong } })),
      ).toBe(false);
    }
  });

  it('remembers since when no check runs, only until the merge', () => {
    const quiet = { ci: 'not-started', since: '2026-12-30T10:16:00.000Z' };

    expect(isValid(changed('request-waiting', { quiet }))).toBe(true);
    expect(isValid(changed('merge-initiated', { quiet }))).toBe(true);
    expect(isValid(changed('merge-confirmed', { quiet }))).toBe(false);
    for (const wrong of [{ since: 'now' }, { ci: 'passed' }]) {
      expect(isValid(changed('request-waiting', { quiet: { ...quiet, ...wrong } }))).toBe(false);
    }
  });

  it('names the files that are in the way in the main folder', () => {
    const at = '2026-12-30T10:16:00.000Z';
    const dirty = { kind: 'main-not-level', reason: 'dirty', at, paths: ['README.md'], count: 1 };

    expect(isValid(changed('merge-confirmed', { standing: dirty }))).toBe(true);
    expect(isValid(changed('merge-confirmed', { standing: { ...dirty, paths: [1] } }))).toBe(false);
    expect(isValid(changed('merge-confirmed', { standing: { ...dirty, count: '1' } }))).toBe(false);
  });
});

describe('a Close of the other ways', () => {
  it('has no stage and no field of a Close through a change request', () => {
    const { request } = journalIn('request-waiting');
    const own = stages.filter((stage) => !earlier.some((journal) => journal.stage === stage));
    expect(own).toEqual([
      'archive-prepared',
      'request-initiated',
      'request-waiting',
      'merge-initiated',
      'merge-confirmed',
      'main-level-initiated',
      'cancel-initiated',
    ]);

    for (const journal of earlier) {
      expect(isValid(journal), journal.stage).toBe(true);
      expect(isValid({ ...journal, request }), journal.stage).toBe(false);
      expect(
        isValid({ ...journal, plan: { ...journal.plan, via: 'pull-request' } }),
        journal.stage,
      ).toBe(false);
      for (const stage of own) {
        expect(isValid({ ...journal, stage }), `${journal.stage} as ${stage}`).toBe(false);
      }
    }
  });

  it('gives its stages to none that goes through a change request', () => {
    const others = new Set<CloseStage>(earlier.map(({ stage }) => stage));
    for (const stage of [...others].filter((stage) => !(stage in requestParts))) {
      expect(isValid({ ...journalIn('request-waiting'), stage }), stage).toBe(false);
    }
  });
});

describe('what a Close through a change request holds', () => {
  const specification = 'spec:5e8727ff-d2f3-4876-abd3-ac3d62b77f98';
  const worktree = [
    'checkout:88f45ddf-ad70-411d-84f4-f4bfa9e0eb17',
    'ref:refs/heads/feature/nevo-12-checkout',
  ];
  const main = ['checkout:' + MAIN_FOLDER, 'ref:refs/heads/main'];
  const worktrees = 'git-worktree-admin:' + context.project.projectId;
  const waits = [specification, ...worktree];

  it.each<[RequestStage, readonly string[], boolean]>([
    ['reserved', waits, false],
    ['archive-prepared', waits, false],
    ['request-initiated', waits, false],
    ['request-waiting', waits, false],
    ['merge-initiated', waits, false],
    ['cancel-initiated', waits, false],
    ['merge-confirmed', worktree, true],
    ['main-level-initiated', [...worktree, ...main], true],
    ['binding-rebound', worktree, true],
    ['disposal-initiated', worktree, true],
    ['completed', [], true],
  ])('in %s', (stage, held, isClosed) => {
    const isHeld = (resource: string): boolean => {
      try {
        closeClaims.assertAvailable([journalIn(stage)], [resource], undefined);

        return false;
      } catch {
        return true;
      }
    };

    expect([specification, ...worktree, ...main, worktrees].filter(isHeld)).toEqual(held);
    expect(isCloseEffective(stage)).toBe(isClosed);
    expect(isLevelPending(stage)).toBe(
      stage === 'merge-confirmed' || stage === 'main-level-initiated',
    );
  });
});
