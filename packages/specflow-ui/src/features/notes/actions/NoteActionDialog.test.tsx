// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowRouter } from '../../../app/router';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { openNote } from '../page/noteEntries.stories-support';
import { NoteActionDialog, type NoteDialogTask } from './NoteActionDialog';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const working: NoteDialogTask = { id: 'T-1', title: 'API', cancelled: false, finished: false };
const finished: NoteDialogTask = { id: 'T-2', title: 'Docs', cancelled: false, finished: true };

const open = (action: 'resolve' | 'retarget', tasks: readonly NoteDialogTask[]) =>
  render(
    <RouterContextProvider
      router={createSpecFlowRouter(createMemoryHistory({ initialEntries: ['/'] }))}
    >
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <NoteActionDialog
          action={action}
          entry={openNote}
          tasks={tasks}
          pending={false}
          error={null}
          onSubmit={() => undefined}
          onOpenChange={() => undefined}
        />
      </LocalizationProvider>
    </RouterContextProvider>,
  );

const offered = () => {
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });

  return screen.getAllByRole('option').map((option) => option.textContent);
};

describe('NoteActionDialog', () => {
  it('offers only Tasks that can still handle the note, and says which are left out', () => {
    open('resolve', [working, finished]);
    fireEvent.click(screen.getByRole('radio', { name: /Task created/ }));
    expect(screen.getByText(/Cancelled and finished Tasks cannot be chosen\./)).toBeTruthy();
    expect(offered()).toEqual(['API']);
    cleanup();

    open('retarget', [working, finished]);
    expect(offered()).toEqual(['Whole specification', 'API']);
  });

  it('offers no resolution into a Task when every Task has finished', () => {
    open('resolve', [finished]);
    expect(screen.getByRole('radio', { name: /Task created/ })).toHaveProperty('disabled', true);
    expect(screen.getAllByText(/has no Task that can still handle a note/)).toHaveLength(2);
  });
});
