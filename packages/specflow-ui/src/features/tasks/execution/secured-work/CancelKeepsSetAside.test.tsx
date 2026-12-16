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
  it('drops exactly the stashed changes its confirmation named, even when the list refreshes while it is open', async () => {
    state.items = [work('a-1', 1), work('a-2', 2)];
    const { container, rerender } = renderNote();
    fireEvent.click(screen.getByText('Drop stashed changes…'));
    // The confirmation takes the note's place: no dialog over the cancel dialog.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const confirmation = () =>
      container.querySelector<HTMLElement>('[data-cancel-drop-set-aside]')!;
    expect(within(confirmation()).getAllByRole('listitem')).toHaveLength(2);

    // The list refreshes while the confirmation is open: a third attempt's work appears.
    state.items = [work('a-1', 1), work('a-2', 2), work('a-3', 3)];
    rerender(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <CancelKeepsSetAside specId="sso" taskId="t-01" />
      </LocalizationProvider>,
    );
    expect(within(confirmation()).getAllByRole('listitem')).toHaveLength(2);

    fireEvent.click(within(confirmation()).getByRole('button', { name: 'Drop stashed changes' }));
    await waitFor(() => expect(state.drop).toHaveBeenCalledTimes(2));
    expect(state.drop.mock.calls.map(([id]) => id)).toEqual(['a-1', 'a-2']);
  });

  it('focuses Back when the confirmation opens, and returns focus to its trigger on Back', () => {
    state.items = [work('a-1', 1)];
    renderNote();
    fireEvent.click(screen.getByText('Drop stashed changes…'));
    const back = screen.getByRole('button', { name: 'Back' });
    expect(document.activeElement).toBe(back);
    expect(
      screen.getByRole('group', { name: 'These stashed changes are deleted for good:' }),
    ).toBeTruthy();

    fireEvent.click(back);
    expect(document.activeElement).toBe(screen.getByText('Drop stashed changes…'));
    expect(state.drop).not.toHaveBeenCalled();
  });
});
