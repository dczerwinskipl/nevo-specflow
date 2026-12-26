// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowRouter } from '../../../app/router';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { NewNoteDialog } from './NewNoteDialog';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('NewNoteDialog', () => {
  it('says first that an agent Turn holds the checkout, links its Session and never sends', () => {
    const onSubmit = vi.fn();
    const router = createSpecFlowRouter(createMemoryHistory({ initialEntries: ['/'] }));
    render(
      <RouterContextProvider router={router}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <NewNoteDialog
            open
            tasks={[]}
            busy={{ sessionId: 'session-1', work: 'Tidy the sign-in error copy' }}
            pending={false}
            error={null}
            onSubmit={onSubmit}
            onOpenChange={() => undefined}
          />
        </LocalizationProvider>
      </RouterContextProvider>,
    );

    expect(screen.getByText(/Tidy the sign-in error copy/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open its session' }).getAttribute('href')).toContain(
      '/sessions/session-1',
    );
    const add = screen.getByRole('button', { name: 'Add note' });
    expect(add).toHaveProperty('disabled', true);
    fireEvent.submit(add.closest('form') ?? document.querySelector('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('says one status: what holds the checkout, not also the change it refused', () => {
    const router = createSpecFlowRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const dialog = (busy?: { sessionId: string; work: string }) => (
      <RouterContextProvider router={router}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <NewNoteDialog
            open
            tasks={[]}
            busy={busy}
            pending={false}
            error={new Error('refused')}
            onSubmit={() => undefined}
            onOpenChange={() => undefined}
          />
        </LocalizationProvider>
      </RouterContextProvider>
    );
    const { rerender } = render(dialog());
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    rerender(dialog({ sessionId: 'session-1', work: 'Tidy the sign-in error copy' }));
    expect(screen.getByText(/Tidy the sign-in error copy/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
