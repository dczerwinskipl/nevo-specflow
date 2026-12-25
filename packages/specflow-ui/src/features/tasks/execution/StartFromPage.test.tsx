// @vitest-environment jsdom
// Run with agent from every page that offers it, through its real button: the default is followed and
// accepted, only a Session the owner picks in the button's menu is a choice of theirs.
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentOption } from '@nevo/specflow-contracts/workflow';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { managedProviders } from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import { fakeTaskAuthoringApi } from '../authoring/authoring.test-support';
import {
  EARLIER_SESSION_ID,
  SESSION_ID,
  agentOptions,
  reuseOption,
} from './agent/agentStart.stories-support';
import type { WorkflowExecutionApi } from './api';
import { SpecificationWorkGroups } from './now/SpecificationWorkGroups';
import { SPEC, TASK, taskWorkflowProjection } from './projections.stories-support';
import { refusal } from './ProjectWorkflowExecution.stories-support';
import { WorkflowNow } from './WorkflowNow';

afterEach(cleanup);

type Available = Extract<AgentOption, { kind: 'available' }>;
const claude: Available = {
  ...(agentOptions.fresh as Available),
  recommendation: { state: 'recommended', excluded: [] },
};
const codex: Available = {
  ...claude,
  launch: { archetype: 'implementer', provider: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
};
/** The role's Session is the default; another one can be continued too. */
const session: Available = {
  ...claude,
  session: {
    preferred: { kind: 'reuse', sessionId: EARLIER_SESSION_ID },
    canStartFresh: true,
    canReuseCurrent: true,
    reuse: [reuseOption(SESSION_ID, 'current'), reuseOption(EARLIER_SESSION_ID, 'earlier')],
  },
};

const now = (subject: { specId: string; taskId?: string }) =>
  function Now(agent: AgentOption): ReactNode {
    return (
      <WorkflowNow
        subject={subject}
        projection={taskWorkflowProjection('ready-agent', { agent })}
        headingId="now"
        links={{}}
        artifactOptions={[]}
      />
    );
  };

const row = (agent: AgentOption): ReactNode => (
  <SpecificationWorkGroups
    specId={SPEC}
    activeWorks={[]}
    attention={[]}
    next={{
      count: 1,
      rows: [
        {
          taskId: TASK,
          title: 'Refresh tokens',
          typeTitle: 'Backend',
          label: { kind: 'fresh' },
          humanOnly: false,
          nextExecution: {
            step: { id: 'implement', title: 'Implementation', kind: 'work', purpose: '' },
            human: true,
            agent,
          },
        },
      ],
    }}
    readAt={0}
    fullTaskHref={(taskId) => `/tasks/${taskId}`}
    onOpenTask={() => undefined}
    onOpenReadyTasks={() => undefined}
  />
);

/** The page shows `shown`; the dialog's check answers `checked`, and codex once a start was refused. */
function renderPage(
  page: (agent: AgentOption) => ReactNode,
  shown: AgentOption,
  checked: AgentOption,
  startAgentExecution: WorkflowExecutionApi['startAgentExecution'],
) {
  stubLayoutApis();
  let refused = false;
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi({
      taskActions: vi.fn(() =>
        Promise.resolve(taskWorkflowProjection('ready-agent', { agent: shown })),
      ),
    }),
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () => Promise.resolve({ items: managedProviders }),
      providerLimits: () => Promise.resolve({ items: [] }),
    },
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      checkAgentExecution: () =>
        Promise.resolve({ position: { step: 'implement' }, agent: refused ? codex : checked }),
      startAgentExecution: (...request) =>
        startAgentExecution(...request).catch((error: unknown) => {
          refused = true;

          throw error;
        }),
    },
  });
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          {page(shown)}
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

async function submit() {
  const dialog = await screen.findByRole('dialog');
  const button = await within(dialog).findByRole<HTMLButtonElement>('button', {
    name: /^(Run|Continue) with agent$/,
  });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);

  return dialog;
}

async function pickInMenu(name: RegExp) {
  const trigger = screen.getByRole('button', { name: 'Other ways to run this step' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

describe.each([
  ['the Task page', now({ specId: SPEC, taskId: TASK })],
  ['the Specification page', now({ specId: SPEC })],
  ["a Task's row", row],
])('Run with agent from %s', (_name, page) => {
  it('refuses a default that changed since the dialog showed it, and starts nothing else', async () => {
    const start = vi
      .fn<WorkflowExecutionApi['startAgentExecution']>(() => new Promise(() => undefined))
      .mockRejectedValueOnce(
        refusal('WORKFLOW_AGENT_UNAVAILABLE', {
          details: { agent: { ...codex, kind: 'unavailable', reason: 'recommendation-changed' } },
        }),
      );
    renderPage(page, claude, claude, start);
    fireEvent.click(screen.getByRole('button', { name: 'Run with agent…' }));
    const dialog = await submit();

    expect(start.mock.lastCall![1]).toMatchObject({
      asRecommended: true,
      provider: 'claude',
      session: { kind: 'fresh' },
    });
    await waitFor(() =>
      expect(within(dialog).getByRole('alert').textContent).toMatch(
        /The recommendation changed: earlier Claude .*, now Codex /,
      ),
    );
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('follows the default of now, not the one the page still shows', async () => {
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(
      () => new Promise(() => undefined),
    );
    renderPage(page, session, codex, start);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with agent…' }));
    await submit();

    expect(start.mock.lastCall![1]).toMatchObject({
      asRecommended: true,
      provider: 'codex',
      session: { kind: 'fresh' },
    });
  });

  it.each([
    ['another Session', /^Continue in/, { kind: 'reuse', sessionId: SESSION_ID }],
    ['a new Session', /^Start in a new session/, { kind: 'fresh' }],
  ])('keeps %s chosen in the menu as the choice of the owner', async (_choice, item, chosen) => {
    const start = vi.fn<WorkflowExecutionApi['startAgentExecution']>(
      () => new Promise(() => undefined),
    );
    renderPage(page, session, session, start);
    await pickInMenu(item);
    await submit();

    expect(start.mock.lastCall![1]).toMatchObject({ session: chosen });
    expect(start.mock.lastCall![1]).not.toHaveProperty('asRecommended');
  });
});
