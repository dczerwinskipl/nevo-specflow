// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentOption, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { ExecutionTargetLine } from './ExecutionTargetLine';
import { resolveExecutionTarget } from './executionTarget';
import { severalSessions } from './sessionChoice.stories-support';
import { claude } from './startRecommendation.stories-support';

afterEach(cleanup);

/** The line of a Task list row, which does not name the agent. */
function lineOf(agent: AgentOption) {
  const target = resolveExecutionTarget({
    position: { kind: 'ready', next: { step: { id: 'review', title: 'Review' }, agent } },
    actions: {},
  } as unknown as WorkflowActionProjection)!;
  const { container } = render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider client={new QueryClient()}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <ExecutionTargetLine specId="sso" target={target} linkSession={false} showAgent={false} />
        </TestServicesRouterContext>
      </QueryClientProvider>
    </LocalizationProvider>,
  );

  return container.querySelector('[data-execution-target]')?.textContent;
}

describe('the execution line of a Task list row', () => {
  const fresh = { ...severalSessions, preferred: { kind: 'fresh' as const }, reuse: [] };

  it('is left out for a new Session alone', () => {
    expect(lineOf({ kind: 'available', launch: claude, session: fresh })).toBeUndefined();
  });

  it('names an existing Session, an agent still to choose and what blocks the start', () => {
    expect(lineOf({ kind: 'available', launch: claude, session: severalSessions })).toBe(
      'Review the solution · attempt 3',
    );
    expect(
      lineOf({
        kind: 'available',
        launch: { archetype: 'reviewer', provider: '', model: '' },
        providerRequired: true,
        modelRequired: true,
        session: fresh,
      }),
    ).toMatch(/^New session·Agent/);
    expect(
      lineOf({
        kind: 'unavailable',
        reason: 'provider-not-ready',
        launch: claude,
        session: fresh,
      }),
    ).toMatch(/^Agent unavailable/);
  });
});
