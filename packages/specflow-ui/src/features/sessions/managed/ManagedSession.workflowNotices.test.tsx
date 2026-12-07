// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell, AppWorkspaceProvider } from '@nevo/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { contributeTo } from '../../../app/ui-modules/contracts';
import { createUiRegistry } from '../../../app/ui-modules/registry';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { NotificationProvider } from '../../../shared/notifications/notifications';
import { installWorkspaceWidth } from '../../../test-support/workspaceWidth.test-support';
import {
  sessionWorkflowNotices,
  type SessionWorkflowNoticeContext,
} from '../extensions/sessionWorkflowNotices';
import { ManagedSession } from './ManagedSession';
import { fixtureSessionId } from './managedSession.stories-support';
import {
  attemptStoppedSnapshot,
  attemptWorkingSnapshot,
  transcriptApi,
} from './managedSession.transcript.stories-support';

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.scrollTo = () => undefined;
  window.scrollTo = () => undefined;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
    onchange: null,
  }));
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

/** A contributed notice that shows what the Session screen gave it. */
function ProbeNotice(context: SessionWorkflowNoticeContext) {
  return <p data-testid="probe">{JSON.stringify(context)}</p>;
}

const modules = createUiRegistry(
  [sessionWorkflowNotices],
  [
    {
      id: 'probe',
      contributions: [
        contributeTo(sessionWorkflowNotices, { id: 'probe', Component: ProbeNotice }),
      ],
    },
  ],
);

function renderSession(
  snapshot: SessionSnapshot,
  workflowSpecification?: { specId: string; collection: 'current' | 'archive' },
) {
  installWorkspaceWidth(1280);
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider client={new QueryClient()}>
        <UiModulesProvider modules={modules}>
          <NotificationProvider>
            <AppShell navigation={<div>Navigation</div>}>
              <AppWorkspaceProvider>
                <ManagedSession
                  sessionId={fixtureSessionId}
                  owner="owner-1"
                  api={transcriptApi(snapshot)}
                  {...(workflowSpecification ? { workflowSpecification } : {})}
                />
              </AppWorkspaceProvider>
            </AppShell>
          </NotificationProvider>
        </UiModulesProvider>
      </QueryClientProvider>
    </LocalizationProvider>,
  );
}

const specification = { specId: 'spec-converge', collection: 'current' as const };
const stopped = () => {
  const served = attemptStoppedSnapshot();

  return {
    ...served,
    session: { ...served.session, agentStep: { ...served.session.agentStep!, taskId: 't-1' } },
  };
};

describe('notices about the workflow step a Session was made for', () => {
  it('gives the contributed notice the Specification, the step and the Session’s own state', async () => {
    renderSession(stopped(), specification);

    const probe = await screen.findByTestId('probe');
    expect(JSON.parse(probe.textContent ?? '')).toEqual({
      sessionId: fixtureSessionId,
      specId: 'spec-converge',
      collection: 'current',
      step: { stepId: 'design', taskId: 't-1' },
      // The agent stopped and its attempt is open: a message continues it.
      messageContinuesAttempt: true,
      composerBusy: false,
    });
  });

  it('names the running Turn, while a message no longer continues the attempt', async () => {
    renderSession(attemptWorkingSnapshot(), specification);

    const probe = await screen.findByTestId('probe');
    expect(JSON.parse(probe.textContent ?? '')).toMatchObject({
      runningTurnId: expect.any(String) as string,
      messageContinuesAttempt: false,
    });
  });

  it('shows none for a Session without a Specification', async () => {
    renderSession(stopped());

    await screen.findByLabelText('Message');
    expect(screen.queryByTestId('probe')).toBeNull();
  });

  it('shows none for a Session not made for a workflow step', async () => {
    const served = stopped();
    const { agentStep: _agentStep, ...session } = served.session;
    renderSession({ ...served, session }, specification);

    await screen.findByLabelText('Message');
    expect(screen.queryByTestId('probe')).toBeNull();
  });
});
