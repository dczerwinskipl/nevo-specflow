// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it } from 'vitest';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { TestServicesRouterContext } from '../../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../../../services';
import { closings } from '../../../../git/next-action/closing.stories-support';
import { refusal } from '../../../authoring/authoring.test-support';
import { SPEC } from '../../projections.stories-support';
import { useClosingCommands } from './useClosingCommands';

afterEach(cleanup);

it.each<[string, Partial<SpecificationClosing>]>([
  ['a closed Specification', { step: 'local-branch', closedAt: '2026-12-30T10:00:00.000Z' }],
  ['another closing', { operationId: 'another' }],
])('drops an old refusal at %s', async (_name, change) => {
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      resumeClose: () => Promise.reject(refusal('CLOSE_CONFLICT', 409)),
    },
  });
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
    </QueryClientProvider>
  );
  const closing = closings['not-allowed']();
  const { result, rerender } = renderHook((of) => useClosingCommands(SPEC, of), {
    wrapper,
    initialProps: closing,
  });

  act(() => result.current.start('resume'));
  await waitFor(() => expect(result.current.refusal).toBeDefined());
  // What refused it: the merge began, and the read after the refusal says so.
  rerender({ ...closing, step: 'merge' });
  expect(result.current.refusal).toBeDefined();
  rerender({ ...closing, ...change });
  expect(result.current.refusal).toBeUndefined();
});
