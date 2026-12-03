// @vitest-environment jsdom
import type { ReactNode } from 'react';
import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentTreeFixture } from '../../../../../../test-support/documents/fixtures';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../../i18n';
import { AssignTypeDialog } from './AssignTypeDialog';
import { NewDocumentDialog } from './NewDocumentDialog';

afterEach(cleanup);

const type = (id: string, title: string) => ({
  id,
  title,
  description: 'd',
  useWhen: 'u',
  instructions: 'i',
});
const entry = (id: string, filename: string, include: 'always' | 'optional') => ({
  id,
  type: id,
  title: id,
  filename,
  include,
  content: '',
});
const catalogue: ArchetypeCatalogue = {
  revision: 'r1',
  documentTypes: [type('overview', 'Overview'), type('decisions', 'Decisions'), type('ux', 'UX')],
  archetypes: [
    {
      id: 'team',
      version: 1,
      title: 'Team',
      description: 'd',
      useWhen: 'u',
      requirements: [{ documentType: 'overview', minCount: 1 }],
      documents: [
        entry('overview', 'overview.md', 'always'),
        entry('decisions', 'decision-log.md', 'optional'),
        entry('ux', 'ux.md', 'optional'),
      ],
    },
  ],
};
const common = {
  tree: documentTreeFixture({
    archetype: { id: 'team', version: 1, title: 'Team' },
    documents: [],
  }),
  catalogue: { isPending: false, retry: () => undefined, data: catalogue },
  busy: false,
  error: { message: 'unconfirmed' },
  onClose: () => undefined,
};
const inLocale = (node: ReactNode) =>
  render(<LocalizationProvider instance={createSpecFlowI18n('en')}>{node}</LocalizationProvider>);

describe('New document full relative path', () => {
  it.each(['', 'Test', 'research/api'])(
    'prefills the selected folder %j and preserves it when changing type',
    (folder) => {
      inLocale(
        <NewDocumentDialog
          {...common}
          unknown={false}
          request={{ folder, type: 'decisions' }}
          specificationTitle="S"
          onSubmit={() => Promise.resolve({ ok: true })}
        />,
      );
      const path = screen.getByRole<HTMLInputElement>('textbox', { name: 'Path' });
      const prefix = folder ? `${folder}/` : '';
      expect(path.value).toBe(`${prefix}decision-log.md`);
      fireEvent.click(screen.getByRole('radio', { name: /UX/ }));
      expect(path.value).toBe(`${prefix}ux.md`);
    },
  );

  it.each(['research/api/notes', 'notes.md'])(
    'submits the edited path %s once, without the starting folder',
    async (edited) => {
      const onSubmit = vi.fn(() => Promise.resolve({ ok: false as const, focusName: true }));
      inLocale(
        <NewDocumentDialog
          {...common}
          unknown={false}
          request={{ folder: 'Test', type: 'decisions' }}
          specificationTitle="S"
          onSubmit={onSubmit}
        />,
      );
      const path = screen.getByRole<HTMLInputElement>('textbox', { name: 'Path' });
      fireEvent.change(path, { target: { value: edited } });
      fireEvent.click(screen.getByRole('radio', { name: /UX/ }));
      expect(path.value).toBe(edited);
      fireEvent.keyDown(path, { key: 'Enter' });
      await act(() => Promise.resolve());
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          path: edited.includes('.') ? edited : `${edited}.md`,
          type: 'ux',
          templateId: 'ux',
        }),
      );
      expect(path.value).toBe(edited);
      expect(document.activeElement).toBe(path);
    },
  );

  it.each([
    'overview.md/notes.md',
    'research/api/notes.md',
    'research/api',
    '../escape.md',
    'research//notes.md',
  ])('blocks invalid or occupied paths: %s', async (edited) => {
    const onSubmit = vi.fn(() => Promise.resolve({ ok: true as const }));
    const tree = documentTreeFixture({
      documents: [],
      dangling: [
        {
          id: 'existing',
          path: 'research/api/notes.md',
          type: 'decisions',
          actions: { delete: { available: true } },
        },
        {
          id: 'parent',
          path: 'overview.md',
          type: 'overview',
          actions: { delete: { available: true } },
        },
      ],
      folders: ['research/api.md'],
    });
    inLocale(
      <NewDocumentDialog
        {...common}
        tree={tree}
        unknown={false}
        request={{ folder: '' }}
        specificationTitle="S"
        onSubmit={onSubmit}
      />,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Path' }), { target: { value: edited } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await act(() => Promise.resolve());
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('the type stays fixed in the unknown state, so a resubmit replays the same body', () => {
  it('New document: the chooser and the name are disabled and Create resubmits the same path', async () => {
    const onSubmit = vi.fn(() => Promise.resolve({ ok: false as const }));
    inLocale(
      <NewDocumentDialog
        {...common}
        unknown
        request={{ folder: '', type: 'decisions' }}
        specificationTitle="S"
        onSubmit={onSubmit}
      />,
    );
    const name = screen.getByRole<HTMLInputElement>('textbox');
    expect(name.disabled).toBe(true);
    const ux = screen.getByRole<HTMLButtonElement>('radio', { name: /UX/ });
    expect(ux.disabled).toBe(true);
    fireEvent.click(ux);
    expect(name.value).toBe('decision-log.md');
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await act(() => Promise.resolve());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'decision-log.md', type: 'decisions' }),
    );
  });

  it('New document: the chooser is enabled while nothing is pending', () => {
    inLocale(
      <NewDocumentDialog
        {...common}
        unknown={false}
        request={{ folder: '', type: 'decisions' }}
        specificationTitle="S"
        onSubmit={() => Promise.resolve({ ok: true })}
      />,
    );
    expect(screen.getByRole<HTMLButtonElement>('radio', { name: /UX/ }).disabled).toBe(false);
  });

  it('Assign type: the chooser is disabled', () => {
    inLocale(
      <AssignTypeDialog
        {...common}
        unknown
        request={{ id: 'd', path: 'a.md' }}
        onSubmit={() => Promise.resolve({ ok: false })}
      />,
    );
    const radios = screen.getAllByRole<HTMLButtonElement>('radio');
    expect(radios.length).toBeGreaterThan(1);
    expect(radios.every((radio) => radio.disabled)).toBe(true);
  });
});
