// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import { closings } from '../../git/next-action/closing.stories-support';
import { specificationKeys } from '../../specs/read-model';
import { fakeTaskAuthoringApi } from '../authoring/authoring.test-support';
import { useTaskActions } from '../authoring/useTaskAuthoring';
import { useSpecificationActions } from './specificationActions';

const SPEC = 'sso';
const allowed = { kind: 'allowed' };
const projection = {
  position: { kind: 'ready' },
  actions: { start: { step: 'design', firstStart: false } },
  task: { approve: allowed },
  specification: { createTask: allowed, taskTypes: [], exit: { close: allowed } },
} as unknown as WorkflowActionProjection;

it('takes back every change of the workflow and the Tasks, as long as the closing goes on', async () => {
  const client = createSpecFlowQueryClient();
  const read = () => Promise.resolve(projection);
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi({ specificationActions: read, taskActions: read }),
  });
  const { result } = renderHook(
    () => [useSpecificationActions(SPEC).data, useTaskActions(SPEC, 't-01').data],
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </QueryClientProvider>
      ),
    },
  );
  const workspace = (data: object) =>
    act(() => {
      client.setQueryData(specificationKeys.detail(SPEC), data);
    });
  await waitFor(() => expect(result.current).toEqual([projection, projection]));

  workspace({ closing: closings['ci-running']() });
  await waitFor(() => expect(result.current[0]?.actions).toEqual({}));
  for (const held of result.current) {
    expect(held?.task).toBeUndefined();
    expect(held?.actions).toEqual({});
    expect(held?.specification?.createTask.kind).toBe('unavailable');
    // The closing itself can still be cancelled.
    expect(held?.specification?.exit).toEqual({ close: allowed });
  }

  workspace({});
  await waitFor(() => expect(result.current).toEqual([projection, projection]));
});
