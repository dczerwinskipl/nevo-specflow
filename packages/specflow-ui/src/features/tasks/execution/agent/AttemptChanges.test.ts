// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
