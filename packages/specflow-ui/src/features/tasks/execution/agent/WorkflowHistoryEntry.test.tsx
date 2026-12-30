// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { Timeline } from '@nevo/ui';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { afterEach, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { takenOverAttemptHistory } from './agentAttempt.stories-support';
import { WorkflowHistoryEntry } from './WorkflowHistoryEntry';
import { workflowTimeline } from './workflowTimeline';

afterEach(cleanup);

type On = Extract<CheckoutGitState, { git: 'on' }>;

/** The owner's own attempt of the Task, ended: the latest one. */
const history = () => {
  const { items, ...rest } = takenOverAttemptHistory();

  return {
    ...rest,
    items: items.map((item) =>
      item.attempt === 3
        ? { ...item, endedAt: '2026-11-13T12:40:00Z', outcome: { kind: 'taken-over' as const } }
        : item,
    ),
  } as Parameters<typeof workflowTimeline>[0] & object;
};

const held = 'agent-working';

it.each<[string, On['waits'], string]>([
  [
    'nobody else commits them',
    { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
    '1 changed file is not committed yet: commit it on the Branch page.',
  ],
  [
    'an agent works',
    { runWithAgent: held, commit: held, confirm: held, close: held },
    '1 uncommitted file',
  ],
])('sends the owner to commit their files only while %s', async (_, waits, line) => {
  const state: On = {
    git: 'on',
    canCommit: true,
    canViewWorktree: true,
    branch: 'feature/sso',
    revision: 'r1',
    files: [{ path: 'src/a.ts', status: 'M', kind: 'outside' }],
    attempts: [],
    waits,
  };
  const services = createSpecFlowAppServices({
    checkoutGitApi: { state: vi.fn(() => Promise.resolve(state)), commit: vi.fn() },
  });
  const entry = workflowTimeline(history()).entries.find(({ kind }) => kind === 'attempt')!;
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <Timeline>
            <WorkflowHistoryEntry entry={entry} items={history().items} specId="sso" />
          </Timeline>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  await waitFor(() => expect(document.querySelector('[data-owner-work]')?.textContent).toBe(line));
});
