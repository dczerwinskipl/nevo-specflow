// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { productIcons } from '../../../../shared/product-icons';
import { SpecificationStateProvider } from '../../../specs/SpecificationStateProvider';
import { AttemptChanges, changeRowIcons } from './AttemptChanges';

afterEach(cleanup);

describe("the icons of an attempt's changes", () => {
  it('mark changed repository files with their own concept, not the Document icon', () => {
    expect(changeRowIcons.files).toBe(productIcons.changedFiles);
    expect([productIcons.document.item, productIcons.document.collection]).not.toContain(
      changeRowIcons.files,
    );
    expect(changeRowIcons.tasks).toBe(productIcons.task.collection);
  });
});

describe('the changes of a planning attempt that created Tasks', () => {
  it('lists the new Tasks by title and their files among the changed files', () => {
    const dir = 'specs/active/sso';
    render(
      createElement(
        LocalizationProvider,
        { instance: createSpecFlowI18n('en') },
        createElement(AttemptChanges, {
          specId: 'sso',
          changes: {
            directory: dir,
            documents: [`${dir}/overview.md`, `${dir}/tasks/login/task.md`],
            tasks: [{ id: 'login', title: 'Sign in with SSO' }],
            files: [`${dir}/tasks/login/sketch.txt`, 'src/a.ts'],
            state: [`${dir}/tasks/login/task.yaml`],
          },
        }),
      ),
    );

    expect(screen.getByText('4 changed files')).toBeTruthy();
    fireEvent.click(screen.getByText('4 changed files'));
    expect(screen.getByText('overview.md')).toBeTruthy();
    expect(screen.getByText('task.md')).toBeTruthy();
    expect(screen.getByText('sketch.txt')).toBeTruthy();
    expect(screen.queryByText('task.yaml')).toBeNull();
    expect(screen.getByText('1 task')).toBeTruthy();
  });
});

describe('the changed files of a committed attempt', () => {
  const dir = 'specs/active/sso';
  const changes = {
    directory: dir,
    documents: [`${dir}/overview.md`],
    tasks: [],
    files: ['src/a.ts'],
    state: [],
  };
  const history = (props: Partial<Parameters<typeof AttemptChanges>[0]> = {}) =>
    createElement(
      LocalizationProvider,
      { instance: createSpecFlowI18n('en') },
      createElement(AttemptChanges, { specId: 'sso', changes, attemptId: 'att-2', ...props }),
    );

  it('open the commit’s changes at a file, while a document still opens the document', () => {
    const openDocument = vi.fn(() => true);
    const viewFile = vi.fn();
    render(history({ openDocument, viewFile }));
    fireEvent.click(screen.getByText('2 changed files'));

    fireEvent.click(screen.getByRole('button', { name: 'a.ts src' }));
    expect(viewFile).toHaveBeenCalledWith('src/a.ts');
    expect(openDocument).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'overview.md' }));
    expect(openDocument).toHaveBeenCalledWith(`${dir}/overview.md`);
    expect(viewFile).toHaveBeenCalledTimes(1);
  });

  it('come back open after Back remounted the history, its opener found again in its row', () => {
    const view = (shown: boolean) => (
      <SpecificationStateProvider>
        {shown ? history({ openDocument: () => true, viewFile: () => undefined }) : null}
      </SpecificationStateProvider>
    );
    const { rerender } = render(view(true));
    fireEvent.click(screen.getByText('2 changed files'));
    const opener = screen.getByRole('button', { name: 'a.ts src' });
    opener.focus();
    // What Back keeps of the opener (WorkspaceContext): its closest focus key and its label.
    const focusKey = opener.closest<HTMLElement>('[data-focus-key]')?.dataset.focusKey;
    const label = opener.getAttribute('aria-label');
    fireEvent.click(opener);

    // The viewer was pushed over the history (it unmounted); Back mounts it again.
    rerender(view(false));
    rerender(view(true));

    expect(focusKey).toBe('attempt-changes:sso:att-2:files');
    expect(
      screen.getByRole('button', { name: '2 changed files' }).getAttribute('aria-expanded'),
    ).toBe('true');
    const row = document.querySelector<HTMLElement>(`[data-focus-key="${focusKey}"]`);
    // The same file again, else (gone from the row) the row's header, its first button.
    expect(row?.querySelector(`button[aria-label="${label}"]`)).toBe(
      screen.getByRole('button', { name: 'a.ts src' }),
    );
    expect(row?.querySelector('button')).toBe(
      screen.getByRole('button', { name: '2 changed files' }),
    );
  });

  it('only name themselves where the viewer is not offered', () => {
    render(history());
    fireEvent.click(screen.getByText('2 changed files'));

    expect(screen.getByText('a.ts')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /a\.ts/ })).toBeNull();
  });
});
