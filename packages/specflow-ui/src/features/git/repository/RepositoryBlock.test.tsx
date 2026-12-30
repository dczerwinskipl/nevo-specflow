// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { ApiError } from '../../../api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { RepositoryBlock } from './RepositoryBlock';

afterEach(cleanup);

type On = Extract<CheckoutGitState, { git: 'on' }>;
type File = On['files'][number];

const state = (files: readonly File[]): CheckoutGitState => ({
  git: 'on',
  canCommit: true,
  canViewWorktree: true,
  branch: 'feature/sso',
  revision: 'r1',
  files: [...files],
  attempts: [],
  waits: { close: 'uncommitted-files' },
});

function renderBlock(git: CheckoutGitState | Error, onOpenRepository?: () => void) {
  const services = createSpecFlowAppServices({
    checkoutGitApi: {
      state: vi.fn(() => (git instanceof Error ? Promise.reject(git) : Promise.resolve(git))),
      commit: vi.fn(),
    },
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

  const everything = <T,>(reason: T) => ({
    runWithAgent: reason,
    commit: reason,
    confirm: reason,
    close: reason,
  });
  const attempt = (of: 'commit-pending' | 'commit-failed') => [
    { attemptId: 'attempt-1', step: 'implement', attempt: 2, state: of, paths: ['src/a.ts'] },
  ];
  const decided = (decision: 'confirm' | 'reject', code = 'COMMIT_BLOCKED') => ({
    step: 'implement',
    attempt: 1,
    decision,
    code,
  });
  const ATTENTION = 'attention';
  const INFO = 'info';

  // What the Engine names is what is said: the owner is asked only where their commit ends the wait.
  it.each<
    [string, Partial<On>, string | undefined, string | undefined, 'filled' | 'offered' | 'waits']
  >([
    [
      'an agent works',
      { waits: everything('agent-working') },
      'Commit waits for the agent',
      INFO,
      'waits',
    ],
    [
      'the outcome of an agent is unknown',
      { waits: everything('agent-outcome-unknown') },
      'Commit waits for the agent',
      INFO,
      'waits',
    ],
    [
      'an attempt is being committed',
      { attempts: attempt('commit-pending'), waits: everything('attempt-commit-pending') },
      'Attempt 2’s work is being committed. Commit waits for it.',
      INFO,
      'waits',
    ],
    [
      'the attempt of another Specification is being committed',
      { waits: { ...everything('attempt-commit-pending'), confirm: undefined } },
      'SpecFlow is committing another agent’s work',
      INFO,
      'waits',
    ],
    [
      'the commit failed in another Specification',
      { waits: { ...everything('other-specification'), confirm: undefined } },
      'Commit required in another specification',
      ATTENTION,
      'waits',
    ],
    [
      'another Specification has files and nothing waits for them',
      { waits: { commit: 'other-specification' } },
      'These files belong to another specification',
      INFO,
      'waits',
    ],
    [
      'the commit of an attempt failed',
      {
        attempts: attempt('commit-failed'),
        waits: { ...everything('attempt-commit-failed'), commit: undefined },
      },
      'Commit required to confirm or reject',
      ATTENTION,
      'filled',
    ],
    [
      'SpecFlow commits its saves',
      { waits: { commit: 'document-save-pending' } },
      'SpecFlow is committing these files',
      INFO,
      'waits',
    ],
    [
      'the commit of a save failed',
      { waits: { commit: 'document-commit-failed', close: 'document-commit-failed' } },
      'A document commit failed. Retry it in Documents.',
      ATTENTION,
      'waits',
    ],
    [
      'a suspension waits',
      { waits: { ...everything('held-suspension'), confirm: undefined } },
      'An agent’s suspension waits for your decision',
      INFO,
      'waits',
    ],
    [
      'an open attempt left them',
      { waits: { runWithAgent: 'attempt-open', close: 'uncommitted-files' } },
      'The agent’s files are committed when the step ends',
      INFO,
      'offered',
    ],
    [
      'they were changed by hand',
      { waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' } },
      'Commit required to run with an agent and to close',
      ATTENTION,
      'filled',
    ],
    [
      'only Close waits',
      { waits: { close: 'uncommitted-files' } },
      'Commit required to close',
      ATTENTION,
      'filled',
    ],
    [
      'the commit of a decision failed',
      {
        uncommittedDecisions: [decided('reject')],
        waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
      },
      'The commit of your rejection failed',
      ATTENTION,
      'filled',
    ],
    [
      'the commits of several decisions failed',
      {
        uncommittedDecisions: [decided('confirm'), decided('reject')],
        waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
      },
      'The commit of your decisions failed',
      ATTENTION,
      'filled',
    ],
    [
      'the commit of a decision left files of it out',
      {
        uncommittedDecisions: [decided('confirm', 'COMMIT_HELD')],
        waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
      },
      'Your confirmation needs a commit',
      ATTENTION,
      'filled',
    ],
    [
      'one of several decisions was left out',
      {
        uncommittedDecisions: [decided('confirm'), decided('reject', 'COMMIT_HELD')],
        waits: { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' },
      },
      'Your decisions need a commit',
      ATTENTION,
      'filled',
    ],
    [
      'Git keeps refusing the automatic commit of a decision',
      {
        uncommittedDecisions: [decided('reject')],
        waits: { commit: 'document-save-pending' },
      },
      'The commit of your rejection failed',
      ATTENTION,
      'waits',
    ],
    [
      'the same, beside the files of another specification',
      {
        uncommittedDecisions: [decided('reject')],
        waits: { commit: 'other-specification' },
      },
      'The commit of your rejection failed',
      ATTENTION,
      'waits',
    ],
    [
      'an agent works meanwhile',
      { uncommittedDecisions: [decided('confirm')], waits: everything('agent-working') },
      'Commit waits for the agent',
      INFO,
      'waits',
    ],
    ['nothing waits', { waits: {} }, undefined, undefined, 'offered'],
  ])('says what waits and offers Commit accordingly: %s', async (_, git, line, tone, action) => {
    renderBlock({
      ...state([{ path: 'src/a.ts', status: 'M', kind: 'outside' }]),
      ...git,
    } as CheckoutGitState);

    const commit = await screen.findByRole<HTMLButtonElement>('button', { name: 'Commit' });
    const note = document.querySelector('[data-repository-note]');
    expect(note?.textContent).toBe(line);
    expect(note?.getAttribute('data-repository-note') ?? undefined).toBe(tone);
    expect(commit.disabled).toBe(action === 'waits');
    expect(commit.className.split(' ').includes('bg-action-primary')).toBe(action === 'filled');
  });

  it.each([
    [
      'COMMIT_BLOCKED',
      'Git could not make the commit. Check .git/index.lock: if it is still there and no Git program is running, delete it. SpecFlow tries again every minute.',
    ],
    [
      'COMMIT_HELD',
      'Some of these files also hold other uncommitted changes, so SpecFlow left them out of its commit. Commit them yourself.',
    ],
    [
      'POST_ACTION_FAILED',
      'Cause: Git could not complete it. SpecFlow tries again every minute. You can also make the commit yourself.',
    ],
  ])('says why a decision has no commit and what to do, behind the (i): %s', async (code, why) => {
    renderBlock({
      ...state([{ path: 'specs/active/sso/.execution/a.yaml', status: 'M', kind: 'saved' }]),
      uncommittedDecisions: [decided('confirm', code)],
      waits: { runWithAgent: 'uncommitted-files' },
    } as CheckoutGitState);

    fireEvent.click(await screen.findByRole('button', { name: 'Why' }));
    expect(await screen.findByText(why)).toBeTruthy();
  });

  it('does not say whose the files are while an agent works, not even when they cannot be told apart', async () => {
    renderBlock({
      ...state([{ path: 'src/a.ts', status: 'M', kind: 'outside' }]),
      incompleteCause: 'too-many-files',
      waits: everything('agent-working'),
    } as CheckoutGitState);

    expect(await screen.findByText('Commit waits for the agent')).toBeTruthy();
    expect(kinds()).toBeUndefined();
    expect(screen.queryByText(/Commit them with Git/)).toBeNull();
  });

  it('offers no commit while a merge is unfinished, and says so', async () => {
    renderBlock({
      ...state([{ path: 'src/a.ts', status: 'M', kind: 'outside' }]),
      operation: { kind: 'merge', startedBy: 'git' },
      waits: { commit: 'git-operation-in-progress' },
    } as CheckoutGitState);

    expect(await screen.findByText('Merge in progress')).toBeTruthy();
    expect(screen.queryByText(/^Commit/)).toBeNull();
  });

  it('says a merge is unfinished even when it changes no file', async () => {
    renderBlock({
      ...state([]),
      operation: { kind: 'merge', startedBy: 'git' },
      waits: { commit: 'git-operation-in-progress' },
    } as CheckoutGitState);

    expect(await screen.findByText('Merge in progress')).toBeTruthy();
    expect(screen.queryByText('All changes committed')).toBeNull();
  });

  it('links to the Repository screen from its header where one is given', async () => {
    const open = vi.fn();
    renderBlock(state([]), open);

    fireEvent.click(await screen.findByRole('button', { name: 'Open repository' }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('says that the repository was replaced and what to do, instead of hiding itself', async () => {
    renderBlock(
      new ApiError({
        kind: 'unavailable',
        operation: 'git.state',
        outcome: 'not-applied',
        retryable: false,
        status: 503,
        code: 'PROJECT_HOME_MISMATCH',
      }),
    );

    expect(await screen.findByText(/was replaced\. Check it, then restart SpecFlow/)).toBeTruthy();
  });

  it('offers no Repository link without a destination', async () => {
    renderBlock(state([]));

    expect(await screen.findByText('All changes committed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open repository' })).toBeNull();
  });
});
