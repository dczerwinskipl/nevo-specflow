import { AppWorkspaceProvider } from '@nevo/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { fakeTaskAuthoringApi } from '../../authoring/authoring.test-support';
import { useTaskActions } from '../../authoring/useTaskAuthoring';
import type { WorkflowExecutionApi } from '../api';
import { SPEC, TASK } from '../projections.stories-support';
import { WorkflowNow } from '../WorkflowNow';
import { findingList, findingsHistory } from './findings.stories-support';
import { findingsStack } from './findingsStack';
import type { NamedFindings } from './findingsModel';

export const never = () => new Promise<never>(() => undefined);

/** The screen over its own reads, as the Secondary shows it. */
export function Screen({ named }: { readonly named?: NamedFindings }) {
  const data = findingsStack.useData({ specId: SPEC, taskId: TASK, ...(named ? { named } : {}) });
  const { component: Component } = findingsStack.screens.findings;

  return data.status === 'ready' ? <Component {...{ data: data.data, params: {} }} /> : null;
}

export const onOpenFindings = vi.fn();
function Now() {
  const projection = useTaskActions(SPEC, TASK).data;

  return projection ? (
    <WorkflowNow
      subject={{ specId: SPEC, taskId: TASK }}
      projection={projection}
      headingId="now"
      links={{ findings: onOpenFindings }}
      firstStart={{ taskId: TASK, typeTitle: 'UI' }}
      artifactOptions={[]}
    />
  ) : null;
}

export function show(
  ui: 'screen' | 'now' | ReactElement,
  read: WorkflowActionProjection | (() => WorkflowActionProjection),
  overrides: Partial<WorkflowExecutionApi> = {},
) {
  stubLayoutApis();
  // The Select scrolls its options into view; jsdom has no layout.
  Element.prototype.scrollIntoView = () => undefined;
  const defaults = createSpecFlowAppServices();
  const execution = {
    ...defaults.workflowExecutionApi,
    history: vi.fn(() => Promise.resolve(findingsHistory())),
    findings: vi.fn(() => Promise.resolve(findingList())),
    decideFinding: vi.fn<WorkflowExecutionApi['decideFinding']>(never),
    answerFinding: vi.fn<WorkflowExecutionApi['answerFinding']>(never),
    finish: vi.fn<WorkflowExecutionApi['finish']>(never),
    listSecuredWork: vi.fn(() => Promise.resolve({ items: [] })),
    ...overrides,
  };
  const client = createSpecFlowQueryClient();
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi({
      taskActions: vi.fn(() => Promise.resolve(typeof read === 'function' ? read() : read)),
    }),
    workflowExecutionApi: execution,
  });
  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services} history={history}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <AppWorkspaceProvider scopeKey="test">
            {ui === 'screen' ? <Screen /> : ui === 'now' ? <Now /> : ui}
          </AppWorkspaceProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { ...execution, client, router: history };
}

export const openMenu = async (id: string) => {
  fireEvent.keyDown(await screen.findByRole('button', { name: `Actions for ${id}` }), {
    key: 'Enter',
  });

  return screen.findByRole('menu');
};
