// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RepositorySection } from './RepositorySection';
import {
  fakeTaskAuthoringApi,
  renderWithAuthoring,
} from '../../../tasks/authoring/authoring.test-support';

const git = vi.hoisted(() => ({
  state: {
    git: 'on',
    branch: 'feature/sso',
    revision: 'r1',
    files: [{ path: 'src/a.ts', status: 'M', kind: 'outside' }],
    incomplete: false,
    attempts: [],
    waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
  },
}));
vi.mock('../../read-model', async (original) => ({
  ...(await original<object>()),
  useCheckoutGitState: () => ({ hidden: false, state: git.state, refetch: vi.fn() }),
}));
afterEach(cleanup);

const show = (waits: object) => {
  git.state = { ...git.state, waits } as typeof git.state;
  renderWithAuthoring(
    <RepositorySection
      {...({
        specId: 'sso',
        data: { title: 'Single sign-on' },
        actions: { openRepository: vi.fn(), openChanges: vi.fn() },
      } as unknown as Parameters<typeof RepositorySection>[0])}
    />,
    fakeTaskAuthoringApi(),
  );
  const section = document.querySelector<HTMLElement>('[data-git-repository]')!;

  return within(section).getByRole<HTMLButtonElement>('button', { name: 'Commit' });
};

it('explains behind an (i) why Commit waits while the outcome of an agent is unknown', async () => {
  const held = 'agent-outcome-unknown';
  expect(show({ runWithAgent: held, commit: held, confirm: held, close: held }).disabled).toBe(
    true,
  );

  screen.getByText('Commit waits for the agent');
  expect(screen.queryByText(/may still be changing files/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Why Commit waits' }));
  await screen.findByText(/may still be changing files/);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await vi.waitFor(() => expect(screen.queryByText(/may still be changing files/)).toBeNull());
});

it.each([
  ['Now asks for the same commit', { runWithAgent: 'uncommitted-files' }, false],
  ['Now asks for none', { close: 'uncommitted-files' }, true],
])('fills Commit only where the page has no other: %s', (_, waits, filled) => {
  expect(show(waits).className.split(' ').includes('bg-action-primary')).toBe(filled);
});
