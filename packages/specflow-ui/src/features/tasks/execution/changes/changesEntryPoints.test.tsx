// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { RecentResult } from '@nevo/specflow-contracts/specs/workspace';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import {
  AppShell,
  AppWorkspace,
  AppWorkspaceProvider,
  WorkspaceHeader,
  useSecondaryNavigation,
} from '@nevo/ui';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { changesStack } from '../../../git';
import { storyCommitChangesApi } from '../../../git/changes/ChangesViewer.stories-support';
import { PROGRAM_SHA, TASK_SHA } from '../../../git/changes/fixtures.stories-support';
import { CommittedRow } from '../agent/AttemptChanges';
import { SessionChangesSection } from '../../contributions/session-context/SessionChangesSection';
import { NowLastCompleted } from '../now/NowLastCompleted';
import { commitChangesOf, recentResultChanges } from './commitChanges';

const SHA = 'c0ffee'.padEnd(40, '0');

/* The viewer hydrates cards as they come near; these tests only open it. */
class IdleIntersectionObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

beforeEach(() => {
  stubLayoutApis();
  vi.stubGlobal('IntersectionObserver', IdleIntersectionObserver);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Providers({
  mode,
  history,
  onHistory,
  children,
}: {
  readonly mode: 'project' | 'demo';
  /** An `Error` is a history the Runtime cannot read. */
  readonly history?: WorkflowHistory | Error;
  /** Called on every workflow history request. */
  readonly onHistory?: () => void;
  readonly children: ReactNode;
}) {
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: mode }) },
    commitChangesApi: storyCommitChangesApi({ delayMs: 0 }),
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      history: () => {
        onHistory?.();

        return history instanceof Error
          ? Promise.reject(history)
          : history
            ? Promise.resolve(history)
            : new Promise<WorkflowHistory>(() => undefined);
      },
    },
  });

  return (
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>{children}</LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

/** A Specification's history with one Implementation attempt, committed or not. */
function historyWith(commit: object): WorkflowHistory {
  return {
    subject: { kind: 'task', specId: 'spec-1', taskId: 'task-1' },
    items: [
      {
        kind: 'attempt',
        sequence: 1,
        step: 'implement',
        stepTitle: 'Implementation',
        attempt: 2,
        startedAt: '2026-12-16T08:00:00Z',
        endedAt: '2026-12-16T09:00:00Z',
        agent: {
          attemptId: 'a-1',
          provider: 'claude',
          sessionId: 's-1',
          turns: 1,
          ended: 'finished',
          events: [],
          work: { documents: [], mixed: [], tasks: [], declared: [], commit },
        },
      },
    ],
  } as unknown as WorkflowHistory;
}

const attempt: SessionStepAttempt = {
  attemptId: 'a-1',
  stepId: 'implement',
  stepTitle: 'Implementation',
  attempt: 2,
  taskId: 'task-1',
};

describe('commitChangesOf', () => {
  it('names only a committed attempt with a sha, and its work in progress', () => {
    const base = { specId: 'spec-1', stepTitle: 'Implementation', attempt: 2 };
    expect(commitChangesOf({ ...base, commit: { state: 'committed' } })).toBeUndefined();
    expect(commitChangesOf({ ...base, commit: { state: 'failed', sha: SHA } })).toBeUndefined();
    expect(
      commitChangesOf({
        ...base,
        commit: { state: 'committed', sha: SHA, suspended: { work: 'commit' } },
      }),
    ).toEqual({
      source: { kind: 'commit', specId: 'spec-1', sha: SHA },
      identity: { kind: 'attempt', step: 'Implementation', attempt: 2, workInProgress: true },
    });
    // Only SpecFlow's records were committed: not the agent's work in progress.
    expect(
      commitChangesOf({ ...base, commit: { state: 'committed', sha: SHA, suspended: {} } })
        ?.identity,
    ).not.toHaveProperty('workInProgress');
  });
});

/** A Task's agent result in the Specification's Now, with the attempt commit the workspace carries. */
const taskResult = (commit?: RecentResult['commit']): RecentResult => ({
  subject: { kind: 'task', taskId: 'task-1', taskTitle: 'Sign-in API' },
  step: { id: 'implement', title: 'Implementation' },
  attempt: 2,
  sequence: 3,
  at: '2026-12-16T09:00:00Z',
  transition: { id: 'done', label: 'Ready for review' },
  target: { kind: 'step', step: { id: 'review', title: 'Review' } },
  actor: { provider: 'claude' },
  ...(commit ? { commit } : {}),
  hasFeedback: false,
});

describe('recentResultChanges', () => {
  it("names a Task result's Task, its work in progress, and nothing without a commit", () => {
    expect(recentResultChanges('spec-1', taskResult())).toBeUndefined();
    expect(recentResultChanges('spec-1', taskResult({ sha: SHA, workInProgress: true }))).toEqual({
      source: { kind: 'commit', specId: 'spec-1', sha: SHA },
      identity: {
        kind: 'attempt',
        step: 'Implementation',
        attempt: 2,
        workInProgress: true,
        subject: 'Sign-in API',
      },
    });
    // The Specification's own result: the host names no Task.
    expect(
      recentResultChanges('spec-1', {
        ...taskResult({ sha: SHA }),
        subject: { kind: 'specification' },
      })?.identity,
    ).toEqual({ kind: 'attempt', step: 'Implementation', attempt: 2 });
  });
});

describe("Last completed in the Specification's Now", () => {
  it("offers View changes for a Task's committed result, read from no history", async () => {
    const onHistory = vi.fn();
    const onViewChanges = vi.fn();
    render(
      <Providers mode="project" onHistory={onHistory}>
        <NowLastCompleted
          items={[taskResult({ sha: SHA })]}
          specId="spec-1"
          showSubject
          changesOf={(item) => recentResultChanges('spec-1', item)}
          onViewChanges={onViewChanges}
        />
      </Providers>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'View changes' }));
    expect(onViewChanges).toHaveBeenCalledWith({
      source: { kind: 'commit', specId: 'spec-1', sha: SHA },
      identity: { kind: 'attempt', step: 'Implementation', attempt: 2, subject: 'Sign-in API' },
    });
    expect(onHistory).not.toHaveBeenCalled();
  });
});

describe('CommittedRow', () => {
  it('offers View changes only for a sha, and only in the project Runtime', async () => {
    const onViewChanges = vi.fn();
    const { rerender } = render(
      <Providers mode="project">
        <CommittedRow sha={SHA} onViewChanges={onViewChanges} />
      </Providers>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'View changes' }));
    expect(onViewChanges).toHaveBeenCalledOnce();

    rerender(
      <Providers mode="project">
        <CommittedRow onViewChanges={onViewChanges} />
      </Providers>,
    );
    await act(async () => Promise.resolve());
    expect(screen.queryByRole('button', { name: 'View changes' })).toBeNull();
    cleanup();

    render(
      <Providers mode="demo">
        <CommittedRow sha={SHA} onViewChanges={onViewChanges} />
      </Providers>,
    );
    await screen.findByText('c0ffee0', { exact: false });
    await act(async () => Promise.resolve());
    expect(screen.queryByRole('button', { name: 'View changes' })).toBeNull();
  });
});

describe('Session Context Changes', () => {
  const renderSection = (history: WorkflowHistory | Error | undefined, open = vi.fn()) =>
    render(
      <Providers mode="project" {...(history ? { history } : {})}>
        <SessionChangesSection
          sessionId="s-1"
          specId="spec-1"
          collection="current"
          attempts={[attempt]}
          open={open}
        />
      </Providers>,
    );

  it('is omitted without a committed attempt', async () => {
    const { container } = renderSection(historyWith({ state: 'none', runs: 0 }));
    await waitFor(() => expect(container.querySelector('[aria-busy]')).toBeNull());
    expect(screen.queryByText('Changes')).toBeNull();
  });

  it('warns when the history cannot be read, never as if nothing was committed', async () => {
    renderSection(new Error('git did not answer'));
    expect(await screen.findByText('Couldn’t load this session’s commits.')).toBeTruthy();
    expect(screen.getByText('Changes')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Implementation · attempt 2/ })).toBeNull();
  });

  it('shows one skeleton row while the history loads, then the attempt that opens the viewer', async () => {
    const { container, unmount } = renderSection(undefined);
    await waitFor(() =>
      expect(container.querySelectorAll('[data-context-skeleton-row]')).toHaveLength(1),
    );
    unmount();

    const open = vi.fn();
    renderSection(historyWith({ state: 'committed', runs: 1, sha: SHA }), open);
    fireEvent.click(await screen.findByRole('button', { name: /Implementation · attempt 2/ }));
    expect(open).toHaveBeenCalledWith(changesStack, {
      source: { kind: 'commit', specId: 'spec-1', sha: SHA },
      identity: { kind: 'attempt', step: 'Implementation', attempt: 2 },
    });
  });
});

let navigation: ReturnType<typeof useSecondaryNavigation> | undefined;
const target = {
  source: { kind: 'commit' as const, specId: 'spec-1', sha: PROGRAM_SHA },
  identity: { kind: 'attempt' as const, step: 'Implementation', attempt: 2 },
};

/** Keeps the workspace's navigation for the test to open the commit's tab with. */
function Navigation() {
  navigation = useSecondaryNavigation();

  return null;
}

const tabTitles = () => navigation?.tabs.tabs.map((tab) => tab.title) ?? [];

function renderWorkspace() {
  render(
    <Providers mode="project">
      <AppShell navigation={<div />}>
        <AppWorkspaceProvider>
          <AppWorkspace>
            <AppWorkspace.Primary header={<WorkspaceHeader title="Session" />}>
              <Navigation />
            </AppWorkspace.Primary>
          </AppWorkspace>
        </AppWorkspaceProvider>
      </AppShell>
    </Providers>,
  );
}

/** The short sha in the viewer's compact toolbar row, `null` where the row omits it. */
const toolbarSha = () =>
  document.querySelector('[data-changes-toolbar] [data-changes-sha]')?.textContent ?? null;

describe('the commit tab', () => {
  it('opening the same commit twice activates its one tab', async () => {
    renderWorkspace();
    await act(async () => void (await navigation?.openTab(changesStack, target)));
    await waitFor(() => expect(tabTitles()).toEqual(['Changes · 37ca67b']));
    await act(async () => void (await navigation?.openTab(changesStack, target)));
    expect(tabTitles()).toEqual(['Changes · 37ca67b']);
  });

  // A split-capable width: the viewer is in a pane, with its compact toolbar row.
  const splitWidth = () =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 1400,
      height: 800,
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1400,
      bottom: 800,
      toJSON: () => ({}),
    });

  it('names the short sha in the toolbar of a pushed viewer, whose header reads only "Changes"', async () => {
    splitWidth();
    renderWorkspace();
    await act(async () => void (await navigation?.open(changesStack, target)));
    await waitFor(() => expect(toolbarSha()).toBe('37ca67b'));
  });

  it('leaves the sha out of the toolbar under a root-tab strip, whose tab names the commit', async () => {
    splitWidth();
    renderWorkspace();
    await act(async () => void (await navigation?.openTab(changesStack, target)));
    await act(
      async () =>
        void (await navigation?.openTab(changesStack, {
          ...target,
          source: { ...target.source, sha: TASK_SHA },
        })),
    );
    await waitFor(() => expect(tabTitles()).toEqual(['Changes · 37ca67b', 'Changes · 3f9a1c7']));
    await waitFor(() => expect(document.querySelector('[data-changes-toolbar]')).not.toBeNull());
    expect(toolbarSha()).toBeNull();
  });
});
