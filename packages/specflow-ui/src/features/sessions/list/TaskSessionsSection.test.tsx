// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionListItem, SessionListPage } from '@nevo/specflow-contracts/sessions';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { TaskSessionsSection } from './TaskSessionsSection';

const list = vi.hoisted(() => vi.fn<() => Promise<SessionListPage>>());
const navigate = vi.hoisted(() => vi.fn());
vi.mock('../../../app/useAppServices', () => ({
  useAppServices: () => ({ sessionAssociationsApi: { list } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('../../../app/navigation/ApplicationLocation', () => ({
  useApplicationCollection: () => 'current',
}));

afterEach(() => {
  cleanup();
  list.mockReset();
  navigate.mockReset();
});

const item = (index: number): SessionListItem => ({
  sessionId: `s-${index}`,
  title: `Session ${index}`,
  providerId: 'claude',
  readiness: 'ready',
  createdAt: '2026-12-10T08:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
  lastActivityAt: '2026-12-10T09:00:00.000Z',
  association: { kind: 'specification', specId: 'sso', taskIds: ['t-1'] },
});

function renderSection(page: SessionListPage) {
  list.mockResolvedValue(page);
  const workspace = {
    ...createSpecificationWorkspaceFixture('working', 'sso'),
    sectionAvailability: { sessions: 'available' as const },
    startSession: { available: true },
  };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <TaskSessionsSection specId="sso" taskId="t-1" workspace={workspace} />
      </LocalizationProvider>
    </QueryClientProvider>,
  );
}

describe("the Task screen's Sessions", () => {
  it('reads the Task’s 10 Sessions by activity and offers All sessions only when there are more', async () => {
    renderSection({ items: [item(1), item(2)] });

    expect(await screen.findByText('Session 1')).not.toBeNull();
    expect(list).toHaveBeenCalledWith(
      { specId: 'sso', taskId: 't-1', archived: 'exclude', order: 'activity', limit: 10 },
      expect.anything(),
    );
    expect(screen.queryByRole('button', { name: 'All sessions' })).toBeNull();
    cleanup();

    renderSection({
      items: Array.from({ length: 10 }, (_, index) => item(index + 1)),
      nextCursor: 'c1',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'All sessions' }));
    expect(navigate).toHaveBeenCalledWith({
      to: '/specs/$specId/sessions',
      params: { specId: 'sso' },
      search: { collection: 'current', taskId: 't-1' },
    });
  });

  it('implies the Task it is on: no kind, an agent step Session named by its step and attempt', async () => {
    renderSection({
      items: [
        item(1),
        {
          ...item(2),
          // The title the Runtime gives an agent step Session.
          title: 'Implementation · attempt 2 · Task one',
          agentStep: {
            stepId: 'implement',
            stepTitle: 'Implementation',
            attempt: 2,
            taskId: 't-1',
            taskTitle: 'Task one',
          },
        },
      ],
    });

    expect(await screen.findByText('Session 1')).not.toBeNull();
    expect(screen.getByText('Implementation · attempt 2')).not.toBeNull();
    expect(screen.queryByText(/^Task$/)).toBeNull();
  });

  it('says the Task has no Session yet and starts one with the Task', async () => {
    renderSection({ items: [] });

    expect(await screen.findByText('No sessions for this task yet')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    expect(navigate).toHaveBeenCalledWith({
      to: '/specs/$specId/sessions/new',
      params: { specId: 'sso' },
      search: { collection: 'current', taskId: 't-1' },
    });
  });
});
