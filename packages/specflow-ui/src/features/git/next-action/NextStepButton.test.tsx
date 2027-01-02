// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowI18n, LocalizationProvider } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { fakeChangeRequestsApi } from '../change-requests/changeRequests.stories-support';
import { NextStepButton } from './NextStepButton';

afterEach(cleanup);

it('ends a draft in Now, and says there when that did not work', async () => {
  const markReady = vi.fn(() => Promise.reject(new Error('No answer')));
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext
        services={createSpecFlowAppServices({
          changeRequestsApi: { ...fakeChangeRequestsApi('draft'), markReady },
        })}
      >
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <NextStepButton
            specId="nevo-6"
            step={{ do: 'mark-ready', number: 82 }}
            title="Calendar"
            provider={{ id: 'github', name: 'GitHub', term: 'pull-request' }}
            variant="primary"
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mark as ready' }));

  await waitFor(() => expect(markReady).toHaveBeenCalledWith('nevo-6', 82));
  expect(await screen.findByText('SpecFlow does not answer.')).toBeTruthy();
});
