// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentNote } from '@nevo/specflow-contracts/notes';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { agentNotesFixture } from '../../agentNotes.stories-support';
import { AgentNotesSection } from './AgentNotesSection';

afterEach(cleanup);

function renderSection(notes: readonly AgentNote[]) {
  const list = vi.fn(() => Promise.resolve({ notes: [...notes] }));
  const services = createSpecFlowAppServices({ agentNotesApi: { list } });
  const view = render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <AgentNotesSection specId="spec-1" />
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

  it('lists each note with its kind, source and target, and discloses the body and refs', async () => {
    renderSection(agentNotesFixture);
    const title = await screen.findByText('Logout does not revoke the refresh token on the server');
    const row = title.closest<HTMLElement>('[data-agent-note]')!;
    expect(row.textContent).toContain('Issue · From T-04, implement, attempt 1 · About T-05');
    expect(screen.getByText(/Idea · From T-04, implement, attempt 2 · About the Specification/));
    expect(screen.queryByText('src/auth/logout.ts:18-31')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: 'Show details' })[0]!);
    expect(screen.getByText('src/auth/logout.ts:18-31')).toBeTruthy();
    expect(screen.getByText('docs/auth.md')).toBeTruthy();
    expect(screen.getByText(/only clears the cookie/)).toBeTruthy();
  });
});
