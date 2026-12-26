// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CloseResult } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../../app/queryClient';
import { runtimeKeys } from '../../../../../app/useRuntimeMode';
import { createSpecFlowI18n, LocalizationProvider } from '../../../../../i18n';
import { createSpecFlowAppServices } from '../../../../../services';
import { refusal } from '../../../authoring/authoring.test-support';
import type { WorkflowExecutionApi } from '../../api';
import { SPEC } from '../../projections.stories-support';
import { interruptedClose } from './close.stories-support';
import { PendingCloseNotice } from './PendingCloseNotice';

afterEach(cleanup);

function renderNotice(operation: CloseResult, resumeClose: WorkflowExecutionApi['resumeClose']) {
  stubLayoutApis();
  const defaults = createSpecFlowAppServices();
  const services = createSpecFlowAppServices({
    workflowExecutionApi: {
      ...defaults.workflowExecutionApi,
      pendingClose: () => Promise.resolve({ operation }),
      resumeClose,
    },
  });
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryData(runtimeKeys.info, { dataMode: 'project' });
  render(
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <PendingCloseNotice specId={SPEC} specTitle="SSO sign-in" />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

it.each(['in-progress', 'recovery-required'] as const)(
  'finishes a Close that stopped on its way (%s), and says what is in the way',
  async (status) => {
    const stopped = { ...interruptedClose, status };
    const held = refusal('CLOSE_CONFLICT', 409);
    Object.assign((held.cause as { data: object }).data, {
      reason: 'held-by-operation',
      heldBy: { kind: 'close', operationId: 'op-2' },
    });
    const resumeClose = vi
      .fn<WorkflowExecutionApi['resumeClose']>()
      .mockRejectedValueOnce(held)
      .mockImplementation(() => new Promise<never>(() => undefined));
    renderNotice(stopped, resumeClose);

    expect(await screen.findByRole('heading', { name: 'Closing was interrupted.' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish closing' }));
    expect(
      await screen.findByText("Another Specification's Close is not finished. Finish it first."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish closing' }));
    await waitFor(() => expect(resumeClose).toHaveBeenCalledTimes(2));
    expect(resumeClose).toHaveBeenLastCalledWith(SPEC, stopped, undefined);
  },
);
