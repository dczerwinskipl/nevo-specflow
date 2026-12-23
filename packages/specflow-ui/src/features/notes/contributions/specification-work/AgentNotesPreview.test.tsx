// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import {
  closedNoteEntries,
  createFixtureAgentNotesApi,
  mixedNoteEntries,
  openNote,
  plannedNote,
} from '../../page/noteEntries.stories-support';
import type { TaskAuthoringApi } from '../../../tasks/authoring/api';
import { AgentNotesPreview } from './AgentNotesPreview';

afterEach(cleanup);

function renderPreview(entries: readonly AgentNoteEntry[], position: 'step' | 'terminal' = 'step') {
  const api = createFixtureAgentNotesApi(entries);
  const list = vi.fn((specId: string, signal?: AbortSignal) => api.list(specId, signal));
  const services = createSpecFlowAppServices({
    agentNotesApi: { ...api, list },
    // Only whether the Specification ended is read of its projection.
    taskAuthoringApi: {
      specificationActions: () => Promise.resolve({ position: { kind: position } }),
    } as unknown as TaskAuthoringApi,
  });
  const view = render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <AgentNotesPreview
            specId="spec-1"
            names={{
              taskTitles: new Map([['T-07', 'Rate-limit session refresh']]),
              sessionTitles: new Map(),
            }}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { ...view, list };
}

const rowTitles = (section: HTMLElement) =>
  within(section)
    .getAllByRole('listitem')
    .map((row) => within(row).getByRole('button').textContent);

describe('AgentNotesPreview', () => {
  it('renders nothing without notes, so the Overview keeps no empty band', async () => {
    const { container, list } = renderPreview([]);
    await waitFor(() => expect(list).toHaveBeenCalledWith('spec-1', expect.anything()));
    expect(container.textContent).toBe('');
  });

  it('shows what needs attention and at most three notes, those first', async () => {
    renderPreview(mixedNoteEntries);
    const section = await screen.findByRole('region', { name: 'Agent notes' });
    expect(within(section).getByText('1 needs attention · 4 total')).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'All notes' })).toBeTruthy();
    const titles = rowTitles(section);
    expect(titles).toHaveLength(3);
    expect(titles[0]).toBe(openNote.note.title);
  });

  it('shows the latest closed notes when none is open', async () => {
    renderPreview(closedNoteEntries);
    const section = await screen.findByRole('region', { name: 'Agent notes' });
    expect(within(section).getByText('0 need attention · 3 total')).toBeTruthy();
    expect(rowTitles(section)).toHaveLength(3);
  });

  it('says what happens next with a note and links the Task that will close it', async () => {
    renderPreview([plannedNote]);
    const row = (await screen.findByText(plannedNote.note.title)).closest<HTMLElement>(
      '[data-agent-note]',
    )!;
    expect(row.textContent).toContain('Issue');
    expect(row.textContent).toContain('its part is done');
    expect(row.textContent).toContain('on hold');
    const [first] = within(row).getAllByRole('link');
    expect(first!.getAttribute('href')).toContain('/specs/spec-1/tasks/T-02');
    expect(row.textContent).not.toContain('attempt');
  });

  it('says an open note of an ended Specification was left open, not that an agent works on it', async () => {
    renderPreview([openNote], 'terminal');
    expect(await screen.findByText('Open when the Specification ended')).toBeTruthy();
    expect(screen.queryByText('Decided; an agent carries it out')).toBeNull();
  });
});
