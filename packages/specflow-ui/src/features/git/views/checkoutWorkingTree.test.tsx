// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import {
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
} from '../branch-update/BranchUpdate.stories-support';
import { useBranchUpdateStatus, useMergeWorkingTree } from '../branch-update/queries';
import { checkoutWorkingTree } from './checkoutWorkingTree';

afterEach(cleanup);

const SPEC = 'sso';
type GitOn = Extract<CheckoutGitState, { git: 'on' }>;
const clean: GitOn = {
  git: 'on',
  branch: 'feature/sign-in',
  revision: 'r1',
  files: [],
  attempts: [],
  waits: {},
};
const file = { path: 'src/a.ts', status: 'M', kind: 'outside' } as const;
const mergeInGit: GitOn = {
  ...clean,
  files: [file],
  operation: { kind: 'merge', startedBy: 'git' },
};
const ownUpdate: GitOn = {
  ...clean,
  files: [file],
  operation: { kind: 'merge', startedBy: 'specflow' },
};
const preview = branchUpdateScenarios['up-to-date']();
const operation = branchUpdateScenarios.conflicts();

describe('checkoutWorkingTree', () => {
  it('sends only a merge SpecFlow did not start to Git', () => {
    expect(checkoutWorkingTree(mergeInGit)).toEqual({
      state: 'merge',
      count: 1,
      startedInGit: true,
    });
    expect(checkoutWorkingTree(ownUpdate)).toEqual({ state: 'merge', count: 1 });
  });

  it('tells changed files from a clean checkout', () => {
    expect(checkoutWorkingTree(clean)).toEqual({ state: 'clean', count: 0 });
    expect(
      checkoutWorkingTree({ ...clean, files: [file], waits: { close: 'uncommitted-files' } }),
    ).toEqual({ state: 'dirty', count: 1 });
    expect(checkoutWorkingTree(undefined)).toBeUndefined();
  });

  it('stays calm about files nobody asks the owner to commit', () => {
    const held = 'agent-working';
    const working: GitOn = {
      ...clean,
      files: [file],
      waits: { runWithAgent: held, commit: held, confirm: held, close: held },
    };
    expect(checkoutWorkingTree(working)).toEqual({ state: 'dirty', count: 1, calm: true });
    expect(checkoutWorkingTree({ ...working, incompleteCause: 'too-many-files' })).toMatchObject({
      calm: true,
    });
    expect(checkoutWorkingTree({ ...clean, incompleteCause: 'too-many-files' })).not.toHaveProperty(
      'calm',
    );
  });
});

/** The working tree as the Repository screen composes it, with status answers given by hand. */
describe('the working tree while the Runtime answers late', () => {
  function renderTree(initialProps: GitOn) {
    const answers: ((status: BranchUpdateStatusView) => void)[] = [];
    const status = vi.fn(
      () => new Promise<BranchUpdateStatusView>((resolve) => answers.push(resolve)),
    );
    const services = branchUpdateServices({ ...fakeBranchUpdateApi(preview), status });
    const client = createSpecFlowQueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
      </QueryClientProvider>
    );
    // Every tree that was shown, so that a hint shown only between two answers is seen too.
    const shown: ReturnType<typeof checkoutWorkingTree>[] = [];
    const view = renderHook(
      (git: GitOn) => {
        const query = useBranchUpdateStatus(SPEC);
        const tree = useMergeWorkingTree(SPEC) ?? checkoutWorkingTree(git);
        shown.push(tree);

        return { query, tree };
      },
      { wrapper, initialProps },
    );
    const answer = async (index: number, next: BranchUpdateStatusView) => {
      await waitFor(() => expect(answers.length).toBeGreaterThan(index));
      act(() => answers[index]!(next));
      await waitFor(() => expect(view.result.current.query.data?.kind).toBe(next.kind));
    };

    return { ...view, shown, answer };
  }

  it('gives no Git hint for an update that appears while the first status read is in flight', async () => {
    const { result, rerender, answer, shown } = renderTree(clean);
    rerender(ownUpdate);
    // Read before the update started.
    await answer(0, preview);

    expect(result.current.tree).toEqual({ state: 'merge', count: 1 });
    expect(shown.some((tree) => tree?.startedInGit)).toBe(false);
  });

  it('drops the hint when a merge started in Git ends and an update starts between two Git reads', async () => {
    const { result, rerender, answer } = renderTree(mergeInGit);
    await answer(0, preview);
    expect(result.current.tree).toHaveProperty('startedInGit', true);

    // No Git state without a merge was read, and no status since.
    rerender({ ...ownUpdate, revision: 'r2' });
    expect(result.current.tree).toEqual({ state: 'merge', count: 1 });
  });

  it('gives no hint when the status after Continue or Abort arrives before the Git state', async () => {
    const { result, rerender, answer, shown } = renderTree(ownUpdate);
    await answer(0, operation);
    act(() => void result.current.query.refetch());
    await answer(1, preview);
    expect(result.current.tree).toEqual({ state: 'merge', count: 1 });

    rerender(clean);
    expect(result.current.tree).toEqual({ state: 'clean', count: 0 });
    expect(shown.some((tree) => tree?.startedInGit)).toBe(false);
  });
});
