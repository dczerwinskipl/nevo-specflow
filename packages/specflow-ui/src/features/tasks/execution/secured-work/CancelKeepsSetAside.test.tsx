// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { CancelKeepsSetAside } from './CancelKeepsSetAside';

const state = vi.hoisted(() => ({
  items: [] as unknown[],
  drop: vi.fn((_attemptId: string) => Promise.resolve()),
}));

vi.mock('./securedWork', () => ({
  useSecuredWork: () => ({
    list: { data: { items: state.items } },
    drop: { mutateAsync: state.drop },
  }),
}));

const work = (attemptId: string, attempt: number): SecuredWork =>
  ({
    attemptId,
    attempt,
    disposition: 'set-aside',
    stepTitle: 'Implementation',
    count: 2,
  }) as unknown as SecuredWork;

const renderNote = () =>
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <CancelKeepsSetAside specId="sso" taskId="t-01" />
    </LocalizationProvider>,
  );

afterEach(() => {
  cleanup();
  state.items = [];
  state.drop.mockClear();
});

describe('CancelKeepsSetAside', () => {
  it('drops exactly the set-aside work its confirmation named, even when the list refreshes while it is open', async () => {
    state.items = [work('a-1', 1), work('a-2', 2)];
    const { rerender } = renderNote();
    fireEvent.click(screen.getByText('Drop set-aside work…'));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);

    // The list refreshes while the confirmation is open: a third attempt's work appears.
    state.items = [work('a-1', 1), work('a-2', 2), work('a-3', 3)];
    rerender(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <CancelKeepsSetAside specId="sso" taskId="t-01" />
      </LocalizationProvider>,
    );
    expect(within(screen.getByRole('alertdialog')).getAllByRole('listitem')).toHaveLength(2);

    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /drop/i }));
    await waitFor(() => expect(state.drop).toHaveBeenCalledTimes(2));
    expect(state.drop.mock.calls.map(([id]) => id)).toEqual(['a-1', 'a-2']);
  });
});
