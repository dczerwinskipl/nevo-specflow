// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ViewPageTitle } from './ApplicationLocation';

const workspace = vi.hoisted(() => ({ supportsSplit: false }));
vi.mock('@nevo/ui', async (original) => ({
  ...(await original<typeof import('@nevo/ui')>()),
  useWorkspaceCapabilities: () => ({ ...workspace, measured: true }),
}));

const titleHidden = () =>
  screen.getByRole('heading', { level: 1, name: 'Tasks' }).classList.contains('sr-only');

it('shows the page title only where the top bar does not say the same', () => {
  workspace.supportsSplit = false;
  const { rerender } = render(<ViewPageTitle>Tasks</ViewPageTitle>);
  // Still the heading and the focus target of the page.
  expect(titleHidden()).toBe(true);
  expect(screen.getByRole('heading', { level: 1 }).tabIndex).toBe(-1);

  rerender(<ViewPageTitle repeatsTopBar={false}>Tasks</ViewPageTitle>);
  expect(titleHidden()).toBe(false);

  workspace.supportsSplit = true;
  rerender(<ViewPageTitle key="wide">Tasks</ViewPageTitle>);
  expect(titleHidden()).toBe(false);
});
