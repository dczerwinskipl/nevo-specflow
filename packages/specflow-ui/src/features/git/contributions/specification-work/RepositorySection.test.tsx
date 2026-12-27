// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { RepositorySection } from './RepositorySection';
import {
  fakeTaskAuthoringApi,
  renderWithAuthoring,
} from '../../../tasks/authoring/authoring.test-support';
import { agentAttemptProjection } from '../../../tasks/execution/agent/agentAttempt.stories-support';

const git = vi.hoisted(() => ({
  state: {
    git: 'on',
    branch: 'feature/sso',
    revision: 'r1',
    files: [{ path: 'src/a.ts', status: 'M', kind: 'outside' }],
    incomplete: false,
    attempts: [],
    waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
  },
}));
vi.mock('../../read-model', async (original) => ({
  ...(await original<object>()),
  useCheckoutGitState: () => ({ hidden: false, state: git.state, refetch: vi.fn() }),
}));
afterEach(cleanup);

const REASON = 'Commit waits for the agent';
const hold = (kind: 'agent-working' | 'agent-outcome-unknown'): WorkflowActionProjection => {
  const { agentAttempt: _, ...waiting } = agentAttemptProjection('unrecorded');

  return { ...waiting, checkoutHold: { kind, redacted: true } };
};

it.each([
  ['its own agent is unknown', agentAttemptProjection('unknown'), true],
  ['an agent elsewhere is unknown', hold('agent-outcome-unknown'), true],
  ['nothing holds the checkout', agentAttemptProjection('unrecorded'), false],
])('offers a commit unless the outcome of an agent is unknown: %s', async (_, projection, held) => {
  renderWithAuthoring(
    <RepositorySection
      {...({
        specId: 'sso',
        data: { title: 'Single sign-on' },
        actions: { openRepository: vi.fn(), openChanges: vi.fn() },
      } as unknown as Parameters<typeof RepositorySection>[0])}
    />,
    fakeTaskAuthoringApi({ specificationActions: vi.fn(() => Promise.resolve(projection)) }),
  );
  if (held) {
    await screen.findByText(REASON);
    // The rest is behind its (i).
    expect(screen.queryByText(/may still be changing files/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Why Commit waits' }));
    await screen.findByText(/may still be changing files/);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await vi.waitFor(() => expect(screen.queryByText(/may still be changing files/)).toBeNull());
  } else {
    await vi.waitFor(() => expect(screen.getByText(/^Commit required/)).toBeTruthy());
  }

  const section = document.querySelector<HTMLElement>('[data-git-repository]')!;
  const commit = within(section).getByRole<HTMLButtonElement>('button', { name: 'Commit' });
  expect(commit.disabled).toBe(held);
  // The commit is not asked for in the same place that says it waits.
  expect(screen.queryByText(/^Commit required/) === null).toBe(held);
});
