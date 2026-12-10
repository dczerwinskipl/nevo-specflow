// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentNote } from '@nevo/specflow-contracts/documents';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { agentNotesFixture } from '../../agentNotes.stories-support';
import { AgentNotesSection } from './AgentNotesSection';

afterEach(cleanup);

function renderSection(
  notes: readonly AgentNote[],
  sessionTitles: ReadonlyMap<string, string> = new Map([
    ['session-review', 'Review security scenarios'],
  ]),
) {
  const list = vi.fn(() => Promise.resolve({ notes: [...notes], total: notes.length }));
  const services = createSpecFlowAppServices({ agentNotesApi: { list } });
  const view = render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <AgentNotesSection
            specId="spec-1"
            // T-02 is one of the Overview's Tasks; T-07 was removed, so its row keeps the id.
            taskTitles={new Map([['T-02', 'Token exchange endpoint']])}
            sessionTitles={sessionTitles}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { ...view, list };
}

describe('AgentNotesSection', () => {
  it('renders nothing without notes, so the Overview keeps no empty band', async () => {
    const { container, list } = renderSection([]);
    await waitFor(() => expect(list).toHaveBeenCalledWith('spec-1', expect.anything()));
    expect(container.textContent).toBe('');
  });

  it('names Tasks and steps by title, a removed Task by its id, and discloses the Markdown body', async () => {
    renderSection(agentNotesFixture);
    const title = await screen.findByText(
      'Session refresh has no rate limit on the token endpoint',
    );
    const row = title.closest<HTMLElement>('[data-agent-note]')!;
    await waitFor(() =>
      expect(row.textContent).toContain(
        'From Token exchange endpoint: Implementation, attempt 1 · About T-07',
      ),
    );
    await waitFor(() => expect(row.textContent).toContain('About T-07'));
    expect(screen.getByText(/attempt 2 · About the Specification$/)).toBeTruthy();
    expect(screen.queryByText('src/auth/refresh.ts:18-31')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: 'Show details' })[0]!);
    expect(await screen.findByRole('heading', { name: 'What I saw' })).toBeTruthy();
    expect(screen.getByText('src/auth/refresh.ts:18-31')).toBeTruthy();
    expect(screen.getByText(/replayed without limit/)).toBeTruthy();
  });

  it('names the conversation a note came from, or a conversation when its Session is not listed', async () => {
    const [, , conversation] = agentNotesFixture;
    const view = renderSection([conversation!]);
    const row = (
      await screen.findByText('The redirect allowlist accepts any subdomain')
    ).closest<HTMLElement>('[data-agent-note]')!;
    await waitFor(() =>
      expect(row.textContent).toContain(
        'From the conversation “Review security scenarios” · About T-04',
      ),
    );
    view.unmount();

    renderSection([conversation!], new Map());
    expect(await screen.findByText('From a conversation · About T-04')).toBeTruthy();
  });
});
