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
  rejectedNote,
} from '../../page/noteEntries.stories-support';
import { AgentNotesPreview } from './AgentNotesPreview';

afterEach(cleanup);

function renderPreview(entries: readonly AgentNoteEntry[]) {
  const api = createFixtureAgentNotesApi(entries);
  const list = vi.fn((specId: string, signal?: AbortSignal) => api.list(specId, signal));
  const services = createSpecFlowAppServices({ agentNotesApi: { ...api, list } });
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

  it('shows the counts and at most three notes, the open one first', async () => {
    renderPreview(mixedNoteEntries);
    const section = await screen.findByRole('region', { name: 'Agent notes' });
    expect(within(section).getByText('1 open · 4 total')).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'All notes' })).toBeTruthy();
    const titles = rowTitles(section);
    expect(titles).toHaveLength(3);
    expect(titles[0]).toBe(openNote.note.title);
    // Then the latest closed one (rejected after the two done ones).
    expect(titles[1]).toBe(rejectedNote.note.title);
  });

  it('shows the latest closed notes when none is open', async () => {
    renderPreview(closedNoteEntries);
    const section = await screen.findByRole('region', { name: 'Agent notes' });
    expect(within(section).getByText('0 open · 3 total')).toBeTruthy();
    expect(rowTitles(section)).toHaveLength(3);
  });

  it('keeps rows simple: status, date and target, the kind as the mark’s name, no source', async () => {
    renderPreview([openNote]);
    const row = (await screen.findByText(openNote.note.title)).closest<HTMLElement>(
      '[data-agent-note]',
    )!;
    expect(within(row).getByRole('img', { name: 'Issue' })).toBeTruthy();
    expect(row.textContent).toContain('Open');
    expect(row.textContent).toContain('Rate-limit session refresh');
    expect(row.textContent).not.toContain('attempt');
    expect(row.textContent).not.toContain('Issue');
    expect(within(row).queryByRole('button', { name: 'Show details' })).toBeNull();
  });
});
