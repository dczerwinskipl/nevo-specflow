// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { NotesListEmpty } from './NotesList';
import { UnreadableNotes } from './UnreadableNotes';

afterEach(cleanup);

const NOTE = 'd462a155-b41d-4c0b-bff9-fba62fdff136';
const LOST = `${NOTE}.16fd499a-9332-49e9-b806-f63b01b74fbd.yaml`;
const file = (name: string) => ({ noteId: NOTE, path: `notes/${name}.yaml` });

describe('UnreadableNotes', () => {
  it('gives the advice in the owner’s language and keeps the words of a parser', () => {
    render(
      <LocalizationProvider instance={createSpecFlowI18n('pl')}>
        <UnreadableNotes
          specEnded={false}
          files={[
            { ...file('a'), reason: 'Not valid YAML: bad indent (line 1, column 9).' },
            {
              ...file('b'),
              reason: 'The earlier change it follows is missing.',
              cause: { code: 'changes-missing', files: [LOST] },
            },
            { ...file('c'), reason: 'They follow in a circle.', cause: { code: 'circle' } },
            { ...file('d'), reason: 'The note is missing.', cause: { code: 'note-missing' } },
          ]}
        />
      </LocalizationProvider>,
    );

    const details = screen.getByRole('button', { name: 'Szczegóły' });
    expect(details.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Kopiuj ścieżkę' })).toBeNull();
    // Two files are gone: the note's own and the earlier change.
    expect(screen.getByText(/^Przywróć brakujące pliki z Gita lub checkoutu/)).toBeTruthy();
    expect(screen.getByText('Przywróć pliki tej notatki z Gita.')).toBeTruthy();

    fireEvent.click(details);
    expect(details.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('button', { name: 'Kopiuj ścieżkę' })).toHaveLength(4);
    const text = document.querySelector('[data-unreadable-notes]')!.textContent;
    expect(text).toContain('Not valid YAML: bad indent (line 1, column 9).');
    expect(text).toContain(`Brakuje wcześniejszej zmiany, po której następuje ten plik: ${LOST}.`);
    expect(text).toContain('Zmiany notatki tworzą zamknięty krąg.');
    expect(text).toContain('Brakuje pliku notatki, której dotyczy ta zmiana.');
    expect(text).not.toMatch(/missing|circle/);
  });

  it('names a missing file once, and gives no advice for a file with an error in it', () => {
    const show = (files: Parameters<typeof UnreadableNotes>[0]['files']) =>
      render(
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <UnreadableNotes specEnded={false} files={files} />
        </LocalizationProvider>,
      );
    const lost = { reason: 'Missing.', cause: { code: 'changes-missing' as const, files: [LOST] } };
    show([
      { ...file('a'), ...lost },
      { ...file('b'), ...lost },
    ]);
    expect(screen.getByText(/^Restore the missing file from Git/)).toBeTruthy();
    cleanup();

    show([{ ...file('a'), reason: 'Not valid YAML.' }]);
    expect(screen.queryByText(/from Git/)).toBeNull();
    expect(screen.getByText(/^The specification cannot complete/)).toBeTruthy();
  });
});

describe('NotesListEmpty', () => {
  const empty = (someUnreadable: boolean) =>
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <NotesListEmpty
          view="attention"
          counts={{ attention: 0, planned: 1, all: 1 }}
          searching={false}
          someUnreadable={someUnreadable}
          onViewChange={vi.fn()}
          onClearSearch={vi.fn()}
        />
      </LocalizationProvider>,
    );

  it('does not say that nothing needs the owner beside notes that cannot be read', () => {
    empty(true);
    expect(screen.getByText('No other note needs you')).toBeTruthy();
    expect(screen.queryByText('Nothing needs you')).toBeNull();
    expect(document.querySelector('svg')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show planned' })).toBeTruthy();
    cleanup();

    empty(false);
    expect(screen.getByText('Nothing needs you')).toBeTruthy();
  });
});
