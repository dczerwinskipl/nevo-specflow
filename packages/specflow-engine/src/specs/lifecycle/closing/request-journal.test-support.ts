import type { ResolvedProjectHome } from '../../../project/home/home';
import {
  fingerprintCloseIntent,
  resourcesForClosePlan,
  type CloseArchiveRequest,
  type CloseJournal,
  type CloseStage,
  type GitClosePlan,
} from '../model';

const operationId = 'c7a4b0de-1111-4111-8111-111111111111';
const specId = '5e8727ff-d2f3-4876-abd3-ac3d62b77f98';
const at = '2026-12-30T10:16:00.000Z';
const sha = (digit: string): string => digit.repeat(40);

export const WORK_BRANCH = 'feature/nevo-12-Checkout';
export const MAIN_FOLDER = '9886d107-1c01-4599-b32c-e0fa84edb5e6';

const start: CloseArchiveRequest = {
  startedAt: at,
  startedBy: 'local:owner',
  since: sha('1'),
  archiveTree: sha('2'),
  activeFiles: [
    { relativePath: 'specs/active/checkout/overview.md', sha256: 'a'.repeat(64) },
    { relativePath: 'specs/active/checkout/specification.yaml', sha256: 'b'.repeat(64) },
  ],
  branch: 'specflow/archive-nevo-12-c7a4b0de',
};
const prepared = { prepared: { commit: sha('3'), base: sha('1') } };
const waiting = {
  ...prepared,
  pushed: sha('3'),
  changeRequest: { number: 81, url: 'https://github.example/acme/shop/pull/81' },
};
const merged = { ...waiting, merged: { commit: sha('4'), at } };

/** What a Close through a change request has written of it in each of its stages. */
export const requestParts = {
  reserved: {},
  'archive-prepared': prepared,
  'request-initiated': { ...prepared, pushed: sha('3') },
  'request-waiting': waiting,
  'merge-initiated': { ...waiting, merge: { headCommit: sha('3'), startedAt: at } },
  'merge-confirmed': merged,
  'main-level-initiated': {
    ...merged,
    level: { from: sha('1'), to: sha('4'), workspaceId: MAIN_FOLDER },
  },
  'binding-rebound': merged,
  'disposal-initiated': merged,
  completed: merged,
  'cancel-initiated': { ...waiting, closedAt: at },
} satisfies Partial<Record<CloseStage, Partial<CloseArchiveRequest>>>;

export type RequestStage = keyof typeof requestParts;

/** The journal of a Close through a change request in `stage`, as the code writes it. */
export function requestJournal(
  { projectId, gitInstanceId }: ResolvedProjectHome['project'],
  stage: RequestStage,
): CloseJournal {
  const plan: GitClosePlan = {
    kind: 'specification-close',
    via: 'pull-request',
    operationId,
    specId,
    fingerprint: fingerprintCloseIntent({
      kind: 'specification-close',
      operationId,
      specId,
      integrateToTargetBranch: true,
    }),
    slug: 'checkout',
    location: 'active',
    registryRevision: 4,
    bindingGeneration: 3,
    source: {
      workspaceId: '88f45ddf-ad70-411d-84f4-f4bfa9e0eb17',
      instanceId: '1ffdc807-0eaa-41ec-be4b-0335e3bc9ca8',
      root: '/work/shop-worktrees/checkout',
      branch: WORK_BRANCH,
      head: sha('5'),
    },
    targetBranch: 'main',
    integrateToTargetBranch: true,
    configRevision: 'c'.repeat(64),
    resources: [],
  };
  const isRebound =
    stage === 'binding-rebound' || stage === 'disposal-initiated' || stage === 'completed';

  return {
    version: 1,
    projectId,
    gitInstanceId,
    stage,
    plan: { ...plan, resources: resourcesForClosePlan(plan, projectId) },
    securedWork: [],
    cleanup: { folder: 'nevo-12' },
    request: { ...start, ...requestParts[stage] },
    ...(isRebound ? { reboundRevision: 6 } : {}),
    ...(stage === 'completed' ? { outcome: 'integrated-and-removed' as const } : {}),
  };
}
