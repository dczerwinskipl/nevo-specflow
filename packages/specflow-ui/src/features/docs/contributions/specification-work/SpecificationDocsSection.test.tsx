// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { workspaceKeys } from '../../../workspaces/read-model';
import { SpecificationDocsSection } from './SpecificationDocsSection';

afterEach(cleanup);

it.each([
  [false, 'shop'],
  [true, 'Open the documentation'],
])('names the workspace unless the documentation is the project’s: %s', (isOfProject, name) => {
  const client = createSpecFlowQueryClient();
  client.setQueryData(workspaceKeys.list, {
    projectFolderId: 'main',
    workspaces: [{ workspaceId: 'main', name: 'shop' }],
  });
  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={createSpecFlowAppServices()}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <SpecificationDocsSection workspaceId="main" isOfProject={isOfProject} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  expect(screen.getByText(name)).toBeTruthy();
});
