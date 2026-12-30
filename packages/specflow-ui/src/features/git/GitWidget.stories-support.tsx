import { useMemo } from 'react';
import type { CheckoutFile, CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { ApiError } from '../../api';
import { WorkflowExecutionFixture } from '../tasks/execution/ProjectWorkflowExecution.stories-support';
import type { CheckoutGitApi } from './read-model';

/*
 * The Git widget on the real routed screens (the Overview, the Task page) with the checkout's Git
 * state as data: every state of the reviewed mock and the owner review of 2026-11-30.
 */

const DIR = 'specs/active/single-sign-on';
const BRANCH = 'feature/nevo-3-single-sign-on';
const file = (path: string, extra: Partial<CheckoutFile> = {}): CheckoutFile => ({
  path,
  status: 'M',
  kind: 'saved',
  ...extra,
});

/** Saved in SpecFlow only: Close waits, Run with agent does not. */
const SAVED: readonly CheckoutFile[] = [
  file(`${DIR}/overview.md`),
  file(`${DIR}/ux.md`, { group: `${DIR}/requirements.md` }),
  file(`${DIR}/requirements.md`, { group: `${DIR}/requirements.md` }),
  file(`${DIR}/decisions.md`),
];

/** Seven files, three changed outside SpecFlow: Run with agent and Close wait. */
const DIRTY: readonly CheckoutFile[] = [
  ...SAVED,
  file('packages/identity/src/sign-in.ts', { kind: 'outside' }),
  file('packages/identity/src/sign-in.test.ts', { kind: 'outside', status: 'A' }),
  file('packages/shared/src/navigation.ts', { kind: 'outside' }),
];

/** A taken-over attempt's work on the Task page. */
const TAKEN_OVER: readonly CheckoutFile[] = [
  file(`${DIR}/tasks/t-04/task.md`, { kind: 'attempt', attemptId: 'attempt-1' }),
  file('packages/identity/src/return-to-project.ts', { kind: 'attempt', attemptId: 'attempt-1' }),
  file(`${DIR}/decisions.md`, { kind: 'outside' }),
];

/**
 * The live case of nevo-2 (owner, 2026-12-01): adding a document registers it in
 * `specification.yaml`, so the two are saved together; plus a path five folders deep with
 * siblings at every level (the tree's indent at 375 px).
 */
const REGISTERED: readonly CheckoutFile[] = [
  file(`${DIR}/Test/research.md`, { status: 'A', group: `${DIR}/Test/research.md` }),
  file(`${DIR}/specification.yaml`, { group: `${DIR}/Test/research.md` }),
  file('packages/identity/README.md', { kind: 'outside' }),
  file('packages/identity/src/index.ts', { kind: 'outside' }),
  file('packages/identity/src/sign-in/index.ts', { kind: 'outside' }),
  file('packages/identity/src/sign-in/providers/index.ts', { kind: 'outside' }),
  file('packages/identity/src/sign-in/providers/enterprise/saml-assertion-consumer.ts', {
    kind: 'outside',
    status: 'A',
  }),
  file('packages/identity/src/sign-in/providers/enterprise/oidc-federation.ts', {
    kind: 'outside',
  }),
];

/** Many files over several packages (the tree at 30 and at 100+ files). */
function many(count: number): readonly CheckoutFile[] {
  const packages = ['identity', 'shared', 'billing', 'notifications', 'admin'];
  const folders = ['src', 'src/components', 'src/hooks', 'test'];

  // One long name deep down: the tree keeps its columns and cuts the name, never the status.
  const deep = file(
    'packages/identity/src/sign-in/providers/enterprise-identity-federation/saml-assertion-consumer-service-with-a-very-long-name.ts',
    { kind: 'outside', status: 'A' },
  );

  return Array.from({ length: count }, (_, index) => {
    if (index === 0) {
      return deep;
    }

    const pkg = packages[index % packages.length]!;
    const folder = folders[Math.floor(index / packages.length) % folders.length]!;

    return file(`packages/${pkg}/${folder}/module-${String(index + 1).padStart(3, '0')}.ts`, {
      kind: index % 3 === 0 ? 'saved' : 'outside',
      status: index % 7 === 0 ? 'A' : index % 11 === 0 ? 'D' : 'M',
    });
  });
}

export type GitWidgetCase =
  | 'clean'
  | 'dirty'
  | 'saved-only'
  | 'no-git'
  | 'task-page'
  | 'commit'
  | 'commit-30'
  | 'commit-120'
  | 'committing'
  | 'commit-failed'
  | 'commit-registered';

function stateOf(git: GitWidgetCase): CheckoutGitState {
  if (git === 'no-git') {
    return { git: 'off' };
  }

  const files =
    git === 'clean'
      ? []
      : git === 'saved-only'
        ? SAVED
        : git === 'task-page'
          ? TAKEN_OVER
          : git === 'commit-30'
            ? many(30)
            : git === 'commit-120'
              ? many(120)
              : git === 'commit-registered'
                ? REGISTERED
                : DIRTY;

  return {
    git: 'on',
    canCommit: true,
    canViewWorktree: true,
    branch: BRANCH,
    base: 'main',
    revision: `revision-${git}`,
    files: [...files],
    attempts:
      git === 'task-page'
        ? [
            {
              attemptId: 'attempt-1',
              step: 'implementation',
              attempt: 1,
              taskId: 't-04',
              state: 'taken-over',
              paths: TAKEN_OVER.slice(0, 2).map((entry) => entry.path),
            },
          ]
        : [],
    waits: {
      ...(files.some((entry) => entry.kind !== 'saved')
        ? { runWithAgent: 'uncommitted-files' }
        : {}),
      ...(files.length > 0 ? { close: 'uncommitted-files' } : {}),
    },
  };
}

const blocked = new ApiError({
  kind: 'conflict',
  operation: 'git.commit',
  outcome: 'not-applied',
  retryable: false,
  status: 409,
  code: 'COMMIT_BLOCKED',
});

function apiOf(git: GitWidgetCase): CheckoutGitApi {
  return {
    state: () => Promise.resolve(stateOf(git)),
    commit: () =>
      git === 'commit-failed' ? Promise.reject(blocked) : new Promise(() => undefined),
  };
}

/** One story: the Overview (or the Task page) with the checkout's Git state of `git`. */
export function GitWidgetFixture({ git }: { readonly git: GitWidgetCase }) {
  const api = useMemo(() => apiOf(git), [git]);

  return (
    <WorkflowExecutionFixture
      scenario={git === 'task-page' ? 'history-taken-over' : 'waiting'}
      git={api}
    />
  );
}
