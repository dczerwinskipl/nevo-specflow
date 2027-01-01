// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import type { BranchCommitPage } from '@nevo/specflow-contracts/specs';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { ApiError } from '../../../api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import type { BranchCommit, BranchUpdateApi } from './api';
import {
  SPEC_ID,
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
  refusal,
} from './BranchUpdate.stories-support';
import { commitKind, useCommitHistorySection, type OpenBranchCommitChanges } from './CommitHistory';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const commit = (n: number, authoredAt: string): BranchCommit => ({
  sha: String(n).repeat(40).slice(0, 40),
  shortSha: String(n).repeat(7),
  subject: `Commit ${String(n)}`,
  author: { name: 'Dominik', email: 'owner@example.invalid' },
  authoredAt,
  parents: [],
  merge: false,
});

const page = (
  commits: readonly BranchCommit[],
  nextCursor?: string,
  canViewChanges = false,
): BranchCommitPage => ({
  range: 'branch',
  integration: { branch: 'main', commit: 'b'.repeat(40) },
  head: 'a'.repeat(40),
  total: 3,
  commits: [...commits],
  ...(nextCursor ? { nextCursor } : {}),
  canViewChanges,
});

function History({ onViewChanges }: { readonly onViewChanges?: OpenBranchCommitChanges }) {
  const section = useCommitHistorySection({
    of: SPEC_ID,
    specification: {
      specId: SPEC_ID,
      taskTitle: (taskId) => (taskId === 'task-1' ? 'Sign-in API' : undefined),
      onOpenTask: () => undefined,
    },
    onViewChanges,
  });

  return section ? <div>{section.content}</div> : null;
}

function renderHistory(
  commits: BranchUpdateApi['commits'],
  onViewChanges?: OpenBranchCommitChanges,
) {
  const api = { ...fakeBranchUpdateApi(branchUpdateScenarios.behind()), commits };
  const services = {
    ...branchUpdateServices(api),
    // The demo has a branch's commits too: the page alone says whether they can be opened.
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'demo' as const }) },
  };
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <History {...(onViewChanges ? { onViewChanges } : {})} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

const stale = () => refusal(409, { error: 'Stale', code: 'BRANCH_UPDATE_STALE' });

describe('commit history', () => {
  it('says in its own words that the repository was replaced', async () => {
    const replaced = new ApiError({
      kind: 'unavailable',
      operation: 'specs.branchCommits',
      outcome: 'not-applied',
      retryable: false,
      status: 503,
      code: 'PROJECT_HOME_MISMATCH',
      cause: new HttpClientError('Unavailable', {
        kind: 'http',
        status: 503,
        data: { code: 'PROJECT_HOME_MISMATCH', message: 'From the Runtime.' },
      }),
    });
    renderHistory(() => Promise.reject(replaced));

    expect((await screen.findByRole('alert')).textContent).toContain('then restart SpecFlow');
    expect(screen.queryByText(/From the Runtime/)).toBeNull();
  });

  it("reads an attempt commit as the agent's, named from its model alone", async () => {
    const attempt: BranchCommit = {
      ...commit(1, '2026-12-16T10:00:00Z'),
      specflow: { action: 'attempt-commit', agent: { model: 'claude-opus-4-7' }, resolvers: [] },
    };
    expect(commitKind(attempt)).toBe('agent');
    expect(
      commitKind({ ...attempt, specflow: { kind: 'specification-create', resolvers: [] } }),
    ).toBe('record');
    renderHistory(() => Promise.resolve(page([attempt])));

    expect(await screen.findByText('Agent: Claude · Opus 4.7')).toBeTruthy();
  });

  it('offers View changes on every entry when the page allows it, naming the commit by its subject and Task', async () => {
    const open = vi.fn();
    const merge: BranchCommit = {
      ...commit(2, '2026-12-16T09:00:00Z'),
      subject: 'Merge branch topic',
      parents: ['3'.repeat(40), '4'.repeat(40)],
      merge: true,
    };
    const tasked: BranchCommit = {
      ...commit(1, '2026-12-16T10:00:00Z'),
      specflow: { task: { taskId: 'task-1' }, resolvers: [] },
    };
    renderHistory(() => Promise.resolve(page([tasked, merge], undefined, true)), open);

    const actions = await screen.findAllByRole('button', { name: 'View changes' });
    expect(actions).toHaveLength(2);
    fireEvent.click(actions[0]!);
    expect(open).toHaveBeenLastCalledWith({
      source: { kind: 'commit', specId: SPEC_ID, sha: tasked.sha },
      identity: { kind: 'commit', title: 'Commit 1', subject: 'Sign-in API' },
    });
    fireEvent.click(actions[1]!);
    expect(open).toHaveBeenLastCalledWith({
      source: { kind: 'commit', specId: SPEC_ID, sha: merge.sha },
      identity: { kind: 'commit', title: 'Merge branch topic' },
    });
  });

  it('offers no View changes when the page does not allow it', async () => {
    renderHistory(() => Promise.resolve(page([commit(1, '2026-12-16T10:00:00Z')])), vi.fn());

    expect(await screen.findByText('Commit 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View changes' })).toBeNull();
  });

  it('says the commits could not be read and reads them again on Check again', async () => {
    let fail = true;
    renderHistory(() =>
      fail
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(page([commit(1, '2026-12-16T10:00:00Z')])),
    );

    expect(await screen.findByText(/Couldn't read the commits of this branch/u)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Commit 1')).toBeTruthy();
  });

  it('shows a day once even when Git lists a commit of it again later', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 20, 12) });
    renderHistory(() =>
      Promise.resolve(
        page([
          commit(1, new Date(2026, 11, 10, 12).toISOString()),
          commit(2, new Date(2026, 11, 9, 12).toISOString()),
          commit(3, new Date(2026, 11, 10, 9).toISOString()),
        ]),
      ),
    );

    expect(await screen.findByText('Commit 3')).toBeTruthy();
    expect(screen.getAllByText('Dec 10')).toHaveLength(1);
  });

  it('starts over from the newest commit when the branch moved before Show more', async () => {
    const cursors: (string | undefined)[] = [];
    let moved = false;
    renderHistory((_specId, input) => {
      cursors.push(input.cursor);
      if (input.cursor !== undefined && moved) {
        return Promise.reject(stale());
      }

      return Promise.resolve(
        moved
          ? page([commit(4, '2026-12-16T11:00:00Z')])
          : page([commit(1, '2026-12-16T10:00:00Z')], 'next'),
      );
    });

    const showMore = await screen.findByRole('button', { name: 'Show more' });
    moved = true;
    fireEvent.click(showMore);
    await waitFor(() => expect(cursors).toContain('next'));
    expect(await screen.findByText('Commit 4')).toBeTruthy();
    expect(cursors.at(-1)).toBeUndefined();
  });
});
