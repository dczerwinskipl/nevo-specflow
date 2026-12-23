// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import type { TaskAuthoringApi } from '../../../tasks/authoring/api';
import { createFixtureAgentNotesApi, openNote } from '../../page/noteEntries.stories-support';
import { TaskNotesSection } from './TaskNotesSection';

afterEach(cleanup);

describe('TaskNotesSection', () => {
  it('says an open note of an ended Specification was left open, not that an agent works on it', async () => {
    const about = {
      ...openNote,
      state: { ...openNote.state, target: { taskId: 'T-07' } },
    };
    const services = createSpecFlowAppServices({
      agentNotesApi: createFixtureAgentNotesApi([about]),
      // Only whether the Specification ended is read of its projection.
      taskAuthoringApi: {
        specificationActions: () => Promise.resolve({ position: { kind: 'terminal' } }),
      } as unknown as TaskAuthoringApi,
    });
    render(
      <QueryClientProvider client={createSpecFlowQueryClient()}>
        <TestServicesRouterContext services={services}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <TaskNotesSection specId="spec-1" taskId="T-07" workspace={undefined} />
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Open when the Specification ended')).toBeTruthy();
    expect(screen.queryByText('Decided; an agent carries it out')).toBeNull();
  });
});
