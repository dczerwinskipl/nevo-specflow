// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { productIcons } from '../../../../shared/product-icons';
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
  it('open the commit’s changes at a file, while a document still opens the document', () => {
    const dir = 'specs/active/sso';
    const openDocument = vi.fn(() => true);
    const onOpen = vi.fn();
    render(
      createElement(
        LocalizationProvider,
        { instance: createSpecFlowI18n('en') },
        createElement(AttemptChanges, {
          specId: 'sso',
          changes: {
            directory: dir,
            documents: [`${dir}/overview.md`],
            tasks: [],
            files: ['src/a.ts'],
            state: [],
          },
          openDocument,
          viewFile: { sha: '05f9d80aa', onOpen },
        }),
      ),
    );
    fireEvent.click(screen.getByText('2 changed files'));

    fireEvent.click(screen.getByRole('button', { name: 'a.ts' }));
    expect(onOpen).toHaveBeenCalledWith('src/a.ts');
    expect(openDocument).not.toHaveBeenCalled();
    // Back returns focus to the row it opened from.
    expect(
      screen.getByRole('button', { name: 'a.ts' }).closest<HTMLElement>('[data-focus-key]')?.dataset
        .focusKey,
    ).toBe('view-changes:05f9d80aa:src/a.ts');

    fireEvent.click(screen.getByRole('button', { name: 'overview.md' }));
    expect(openDocument).toHaveBeenCalledWith(`${dir}/overview.md`);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('only name themselves where the viewer is not offered', () => {
    render(
      createElement(
        LocalizationProvider,
        { instance: createSpecFlowI18n('en') },
        createElement(AttemptChanges, {
          specId: 'sso',
          changes: { documents: [], tasks: [], files: ['src/a.ts'], state: [] },
        }),
      ),
    );
    fireEvent.click(screen.getByText('1 changed file'));

    expect(screen.getByText('a.ts')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'a.ts' })).toBeNull();
  });
});
