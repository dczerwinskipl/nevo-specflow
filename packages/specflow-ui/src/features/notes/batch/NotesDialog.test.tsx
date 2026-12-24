// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowRouter } from '../../../app/router';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import type { NoteDialogTask } from '../actions/NoteActionDialog';
import { openNote, reopenedNote } from '../page/noteEntries.stories-support';
import { NotesDialog, type NotesDialogKind } from './NotesDialog';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const working: NoteDialogTask = { id: 'T-1', title: 'API', cancelled: false, finished: false };
const finished: NoteDialogTask = { id: 'T-2', title: 'Docs', cancelled: false, finished: true };

function open(
  kind: NotesDialogKind,
  tasks: readonly NoteDialogTask[],
  leftOut = 0,
  holds = false,
  notes = [openNote, reopenedNote],
) {
  const onSubmit = vi.fn();
  render(
    <RouterContextProvider
      router={createSpecFlowRouter(createMemoryHistory({ initialEntries: ['/'] }))}
    >
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <NotesDialog
          kind={kind}
          notes={notes}
          leftOut={leftOut}
          tasks={tasks}
          holdsCompletion={holds}
          pending={false}
          error={null}
          onSubmit={onSubmit}
          onOpenChange={() => undefined}
        />
      </LocalizationProvider>
    </RouterContextProvider>,
  );

  return onSubmit;
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('NotesDialog', () => {
  it('describes Postpone by the note it is about, and several notes by no text', () => {
    open('postpone', [working], 0, false, [openNote]);
    const describedBy = () => screen.getByRole('dialog').getAttribute('aria-describedby');
    expect(document.getElementById(describedBy()!)?.textContent).toBe(
      `Note: ${openNote.note.title}`,
    );
    cleanup();

    open('postpone', [working]);
    expect(describedBy()).toBeNull();
  });

  it('postpones for later without a reason, and outside only with one', () => {
    const onSubmit = open('postpone', [working], 3);
    expect(
      screen.getByText(/3 selected notes wait for your decision and are left out/),
    ).toBeTruthy();

    press('Postpone 2 notes');
    expect(onSubmit).toHaveBeenLastCalledWith({ kind: 'postpone', until: 'later' });

    fireEvent.click(screen.getByRole('radio', { name: /Outside this Specification/ }));
    press('Postpone 2 notes');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Enter a reason.')).toBeTruthy();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Another team. ' } });
    press('Postpone 2 notes');
    expect(onSubmit).toHaveBeenLastCalledWith({
      kind: 'postpone',
      until: 'outside',
      reason: 'Another team.',
    });
  });

  it('says why later is not possible once no Task has work left', () => {
    open('postpone', [finished]);
    expect(screen.getByRole('radio', { name: /Later in this Specification/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByText(/no Task has work left, so they would come back/)).toBeTruthy();
  });

  it('does not offer later while open notes hold the completion, also without Tasks', () => {
    open('postpone', [], 0, true);
    expect(screen.getByRole('radio', { name: /Later in this Specification/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByText(/at the step that completes it, so they would come back/)).toBeTruthy();
    expect(
      screen
        .getByRole('radio', { name: /Outside this Specification/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('explains giving notes when no Task can still handle them, and offers nothing to send', () => {
    open('plan', [finished]);
    expect(screen.getByText(/has no Task that can still handle a note/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Give to Task' })).toBeNull();
  });
});
