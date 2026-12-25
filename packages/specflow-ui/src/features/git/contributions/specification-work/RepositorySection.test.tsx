// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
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
    waits: { runWithAgent: true, close: true, confirm: false },
  },
}));
vi.mock('../../read-model', async (original) => ({
  ...(await original<object>()),
  useCheckoutGitState: () => ({ hidden: false, state: git.state, refetch: vi.fn() }),
}));
afterEach(cleanup);

const REASON =
  'SpecFlow cannot confirm whether an agent is still running here. Commit waits until that is known.';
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
  } else {
    await vi.waitFor(() => expect(screen.getByText(/^Commit required/)).toBeTruthy());
  }

  const section = document.querySelector<HTMLElement>('[data-git-repository]')!;
  const commit = within(section).getByRole<HTMLButtonElement>('button', { name: 'Commit' });
  expect(commit.disabled).toBe(held);
  // The commit is not asked for in the same place that says it waits.
  expect(screen.queryByText(/^Commit required/) === null).toBe(held);
});
