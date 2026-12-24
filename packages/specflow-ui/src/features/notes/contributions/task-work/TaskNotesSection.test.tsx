// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { TaskAuthoringApi } from '../../../tasks/authoring/api';
import {
  createFixtureAgentNotesApi,
  declinedNote,
  openNote,
  reopenedDecisionNote,
} from '../../page/noteEntries.stories-support';
import { TaskNotesSection } from './TaskNotesSection';

afterEach(cleanup);

function renderSection(entry: AgentNoteEntry, taskId: string, position: 'active' | 'terminal') {
  const services = createSpecFlowAppServices({
    agentNotesApi: createFixtureAgentNotesApi([entry]),
    // Only whether the Specification ended is read of its projection.
    taskAuthoringApi: {
      specificationActions: () => Promise.resolve({ position: { kind: position } }),
    } as unknown as TaskAuthoringApi,
  });
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <TaskNotesSection specId="spec-1" taskId={taskId} workspace={undefined} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

describe('TaskNotesSection', () => {
  it.each([
    ['its agent gave back', declinedNote, 'T-02'],
    ['came back when it was cancelled', reopenedDecisionNote, 'T-05'],
  ])('lists and counts a note that %s', async (_how, entry, taskId) => {
    renderSection(entry, taskId, 'active');

    expect(await screen.findByText(entry.note.title)).toBeTruthy();
    expect(screen.getByText('1 needs attention')).toBeTruthy();
  });

  it('says an open note of an ended Specification was left open, not that an agent works on it', async () => {
    const about = {
      ...openNote,
      state: { ...openNote.state, target: { taskId: 'T-07' } },
    };
    renderSection(about, 'T-07', 'terminal');

    expect(await screen.findByText('Open when the Specification ended')).toBeTruthy();
    expect(screen.queryByText('Decided; an agent carries it out')).toBeNull();
  });
});
