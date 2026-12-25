// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { RepositoryBlock } from './RepositoryBlock';

afterEach(cleanup);

type File = Extract<CheckoutGitState, { git: 'on' }>['files'][number];

const state = (files: readonly File[]): CheckoutGitState => ({
  git: 'on',
  branch: 'feature/sso',
  revision: 'r1',
  files: [...files],
  incomplete: false,
  attempts: [],
  waits: { runWithAgent: false, close: true, confirm: false },
});

function renderBlock(git: CheckoutGitState, onOpenRepository?: () => void) {
  const services = createSpecFlowAppServices({
    checkoutGitApi: { state: vi.fn(() => Promise.resolve(git)), commit: vi.fn() },
  });

  return render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <RepositoryBlock
            specId="spec-1"
            onCommit={() => undefined}
            {...(onOpenRepository ? { onOpenRepository } : {})}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

/** The line that says whose the files are, as read. */
const kinds = () => document.querySelector('[data-repository-kinds]')?.textContent;

describe('RepositoryBlock', () => {
  it('says whose the uncommitted files are, only the kinds there are', async () => {
    renderBlock(
      state([
        { path: 'src/a.ts', status: 'M', kind: 'attempt', attemptId: 'attempt-1' },
        { path: 'src/b.ts', status: 'A', kind: 'attempt', attemptId: 'attempt-1' },
        { path: 'specs/active/sso/.execution/specification.yaml', status: 'M', kind: 'saved' },
      ]),
    );

    expect(await screen.findByText('3 uncommitted files')).toBeTruthy();
    expect(kinds()).toBe('2 by the agent · 1 saved by SpecFlow');
  });

  it("names SpecFlow's own save after a take-over, so one file is not the agent's", async () => {
    renderBlock(
      state([
        { path: 'specs/active/sso/.execution/specification.yaml', status: 'M', kind: 'saved' },
      ]),
    );

    expect(await screen.findByText('1 uncommitted file')).toBeTruthy();
    expect(kinds()).toBe('1 saved by SpecFlow');
  });

  it.each([
    ['commit-pending', null],
    ['commit-failed', 'Commit required to confirm or reject'],
  ] as const)('says what waits for a commit of the owner: %s', async (attempt, line) => {
    const files = [
      { path: 'src/a.ts', status: 'M', kind: 'attempt', attemptId: 'attempt-1' },
    ] as const;
    renderBlock({
      ...state(files),
      attempts: [
        {
          attemptId: 'attempt-1',
          step: 'implement',
          attempt: 1,
          state: attempt,
          paths: ['src/a.ts'],
        },
      ],
      waits: { runWithAgent: true, close: true, confirm: true },
    } as CheckoutGitState);

    expect(await screen.findByText('1 uncommitted file')).toBeTruthy();
    expect(document.querySelector('[data-repository-blocker]')?.textContent ?? null).toBe(line);
  });

  it('links to the Repository screen from its header where one is given', async () => {
    const open = vi.fn();
    renderBlock(state([]), open);

    fireEvent.click(await screen.findByRole('button', { name: 'Open repository' }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('offers no Repository link without a destination', async () => {
    renderBlock(state([]));

    expect(await screen.findByText('All changes committed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open repository' })).toBeNull();
  });
});
