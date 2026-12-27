// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { WorkflowRefusalAlert } from './WorkflowRefusalAlert';

const look = (inDialog: boolean) => {
  const { unmount } = render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <WorkflowRefusalAlert error={new Error('refused')} inDialog={inDialog} />
    </LocalizationProvider>,
  );
  const alert = screen.getByRole('alert');
  const shown = { boxed: /(^|\s)border/u.test(alert.className), text: alert.textContent };
  unmount();

  return shown;
};

it('has a box on a page and none in a dialog, with the same words', () => {
  const page = look(false);
  const dialog = look(true);
  expect(page.boxed).toBe(true);
  expect(dialog).toEqual({ boxed: false, text: page.text });
  expect(page.text).not.toBe('');
});
