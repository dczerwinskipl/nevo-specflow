// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchRemoteErrorBody, BranchUpdateBlocker } from '@nevo/specflow-contracts/specs';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import en from '../../../i18n/locales/en.json';
import {
  RepositoryScreenFixture,
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
} from '../branch-update/BranchUpdate.stories-support';
import {
  AGENT_TURN,
  HOOK_REFUSAL,
  REMOTE_BRANCH,
  REMOTE_HEAD,
  fakeBranchRemoteApi,
  remoteAnswer,
  remoteBranchOf,
  remoteOf,
  remoteRefusal,
  remoteScenarios,
} from './remote.stories-support';
import type { BranchUpdateApi } from '../branch-update/api';
import type { BranchRemoteApi } from '../read-model';
import type { RemoteState } from './remoteView';

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const UNCOMMITTED: BranchUpdateBlocker = {
  kind: 'uncommitted-changes',
  summary: '1 uncommitted file',
  reason: 'The merge needs a clean checkout.',
  remedy: 'Commit or stash it.',
  paths: ['a.ts'],
};

const SEEN = { branch: REMOTE_BRANCH, head: REMOTE_HEAD };

type Calls = { name: string; input?: unknown }[];

function renderScreen(
  state: RemoteState,
  options: Parameters<typeof fakeBranchRemoteApi>[1] = {},
  replace: { update?: Partial<BranchUpdateApi>; remote?: Partial<BranchRemoteApi> } = {},
) {
  stubLayoutApis();
  const calls: Calls = [];
  const services = branchUpdateServices(
    { ...fakeBranchUpdateApi(branchUpdateScenarios.behind()), ...replace.update },
    undefined,
    undefined,
    { ...fakeBranchRemoteApi(state, { ...options, calls }), ...replace.remote },
  );
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <RepositoryScreenFixture />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
  const inputs = (name: string) =>
    calls.filter((call) => call.name === name).map(({ input }) => input);

  return {
    pushes: () => inputs('push'),
    pulls: () => inputs('pull'),
    integrationPulls: () => inputs('pullIntegration'),
    fetches: () => inputs('fetch').length,
  };
}

/** The owner leaves the window and is back after a minute, when a fetch is due again. */
function comeBack() {
  vi.setSystemTime(Date.now() + 61_000);
  fireEvent.blur(window);
  fireEvent.focus(window);
}

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const push = () => press('Push');
/** The branch has a commit the screen did not show yet. */
const moved = (state: 'to-push' | 'to-pull') =>
  remoteOf(state, { branch: remoteBranchOf(state, { head: 'e5'.repeat(20) }) });
const failed = (kind: 'unreachable' | 'auth'): BranchRemoteErrorBody => ({
  error: 'x',
  code: 'PUSH_FAILED',
  failure: { kind, detail: 'fatal: from Git' },
});

describe('Push', () => {
  it.each<[string, unknown, RemoteState | undefined, string]>([
    ['the hook', remoteRefusal(HOOK_REFUSAL), undefined, 'The pre-push hook stopped the push.'],
    [
      'the remote',
      remoteRefusal({ error: 'x', code: 'PUSH_REFUSED', refusedBy: 'remote', detail: 'no' }),
      undefined,
      'origin refused the push.',
    ],
    [
      // The fetch of the push failed too: the line under the branch does not say it again.
      'no connection',
      remoteRefusal(failed('unreachable'), 503),
      remoteOf('to-push', { fetch: { failure: { kind: 'unreachable' } } }),
      'Cannot reach origin.',
    ],
    [
      'no access',
      remoteRefusal(failed('auth'), 503),
      undefined,
      'Git has no access to origin. Sign in and push again.',
    ],
    [
      'a branch that moved',
      remoteRefusal({ error: 'x', code: 'PUSH_STALE' }),
      moved('to-push'),
      'The branch has changed. Check it and push again.',
    ],
    [
      'no answer',
      new Error('timeout'),
      undefined,
      'SpecFlow did not answer. Fetch to see whether the push went through.',
    ],
    ['no permission', remoteAnswer('forbidden', 403), undefined, 'You may not push this branch.'],
    [
      'a Runtime that broke',
      remoteAnswer('server', 500),
      undefined,
      en.apiErrors.kind.server.description,
    ],
    [
      'commits that are only on the remote',
      remoteRefusal({ error: 'x', code: 'PUSH_REJECTED' }),
      remoteOf('diverged'),
      'The pull merges them with your commits.',
    ],
  ])('says once what stopped it: %s', async (_name, pushFails, after, text) => {
    const { pushes } = renderScreen(remoteOf('to-push'), {
      pushFails,
      ...(after ? { after } : {}),
    });
    await push();

    expect(await screen.findAllByText(text)).toHaveLength(1);
    // Git's own text is there only behind Details.
    expect(
      screen
        .queryAllByRole('button', { name: 'Details' })
        .every((toggle) => toggle.getAttribute('aria-expanded') === 'false'),
    ).toBe(true);
    expect(pushes()).toEqual([SEEN]);
  });

  it('asks before it creates the branch on the remote, also when it was deleted there', async () => {
    const { pushes } = renderScreen(remoteOf('to-push'), {
      pushFails: remoteRefusal({ error: 'x', code: 'PUSH_CONFIRMATION_REQUIRED' }),
      after: remoteOf('unpublished'),
    });
    await push();
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Publish branch' })).toBeTruthy();
    expect(dialog.getByText('Remote repository').nextSibling?.textContent).toBe(
      'origin · github.com',
    );
    expect(dialog.getByText('5 commits to push')).toBeTruthy();
    expect(dialog.queryByText('docs(specification): create Single sign-on')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Show commits' }));
    expect(dialog.getByText('docs(specification): create Single sign-on')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Publish branch' }));

    expect(await screen.findByText('Everything is committed and pushed.')).toBeTruthy();
    expect(pushes()).toEqual([SEEN, { ...SEEN, publish: true }]);
  });

  it('keeps the focus at what is pushed once its dialog closes', async () => {
    let answer: () => void = () => undefined;
    const pushed = new Promise<void>((resolve) => (answer = resolve));
    const remote = fakeBranchRemoteApi(remoteOf('unpublished'));
    renderScreen(
      remoteOf('unpublished'),
      {},
      { remote: { ...remote, push: (...input) => pushed.then(() => remote.push(...input)) } },
    );
    const section = () => document.querySelector('[data-repository-page]')!;
    const open = async () => {
      const button = await screen.findByRole('button', { name: 'Push' });
      button.focus();
      fireEvent.click(button);

      return within(await screen.findByRole('dialog'));
    };

    fireEvent.click((await open()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Push' })),
    );

    fireEvent.click((await open()).getByRole('button', { name: 'Publish branch' }));
    // The button gives way to the progress, and that to the result.
    await screen.findByText('Pushing…');
    await waitFor(() => expect(section().contains(document.activeElement)).toBe(true));
    await act(() => {
      answer();

      return pushed;
    });
    await screen.findByText('Everything is committed and pushed.');
    expect(section().contains(document.activeElement)).toBe(true);
  });
});

describe('Pull', () => {
  const stays = (reason: 'dirty' | 'busy') => ({ pull: { moved: false as const, reason } });
  const overwrites = (paths: string[], count = paths.length) => ({
    pull: { moved: false as const, reason: 'ignored-file-in-the-way' as const, paths, count },
  });

  it.each<[string, Parameters<typeof fakeBranchRemoteApi>[1], string]>([
    ['the branch moved', {}, 'Everything is committed and pushed.'],
    ['uncommitted files', stays('dirty'), 'There are uncommitted changes. Commit or discard them.'],
    ['a branch in use', stays('busy'), 'The branch is in use. Pull when the work has finished.'],
    [
      'one file in the way',
      overwrites(['local.env']),
      'Pull would overwrite local.env. Move or rename it.',
    ],
    [
      'several files in the way',
      overwrites(['local.env', 'cache/a.bin'], 60),
      'Pull would overwrite 60 files. Move or rename them.',
    ],
    [
      'a branch that moved here',
      {
        pullFails: remoteRefusal({ error: 'x', code: 'PULL_STALE' }),
        after: moved('to-pull'),
      },
      'The branch has changed. Check it and pull again.',
    ],
    [
      'no permission',
      { pullFails: remoteAnswer('forbidden', 403) },
      'You may not pull this branch.',
    ],
    [
      'no answer',
      { pullFails: new Error('timeout') },
      'SpecFlow did not answer. Fetch to see the current state.',
    ],
  ])('says how it ended: %s', async (_name, options, text) => {
    const { pulls } = renderScreen(remoteOf('to-pull'), options);
    await press('Pull');

    expect(await screen.findByText(text)).toBeTruthy();
    expect(pulls()).toEqual([SEEN]);
  });

  it('names several files it would overwrite behind Details', async () => {
    renderScreen(remoteOf('to-pull'), overwrites(['local.env', 'cache/a.bin']));
    await press('Pull');
    await screen.findByText(/^Pull would overwrite/);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    expect(screen.getByText(/local\.env\s+cache\/a\.bin/)).toBeTruthy();
  });

  it('names the local integration branch it shows', async () => {
    const { integrationPulls } = renderScreen(remoteScenarios['local-main-behind']());
    await press('Repository details');
    await press('Pull main');

    await waitFor(() => expect(integrationPulls()).toEqual([{ branch: 'main' }]));
  });
});

describe('A fetch after a push that failed', () => {
  const HOOK = 'The pre-push hook stopped the push.';
  const UNKNOWN = 'SpecFlow did not answer. Fetch to see whether the push went through.';
  const first = remoteOf('to-push').fetch;
  const later = { at: '2026-12-26T12:00:00.000Z' };

  it('takes every message away when the owner asks for it', async () => {
    renderScreen(remoteOf('to-push'), { pushFails: remoteRefusal(HOOK_REFUSAL) });
    await push();
    await screen.findByText(HOOK);
    await press('Fetch');

    await waitFor(() => expect(screen.queryByText(HOOK)).toBeNull());
  });

  it.each<[string, unknown, RemoteState['fetch'], string, string | RegExp | undefined]>([
    ['answers an open question', new Error('timeout'), later, UNKNOWN, undefined],
    [
      'says why the remote is out of reach now',
      remoteRefusal(failed('auth'), 503),
      { ...later, failure: { kind: 'unreachable' } },
      'Git has no access to origin. Sign in and push again.',
      /^Cannot reach origin\. Data from \S/u,
    ],
    ['leaves a refusal alone', remoteRefusal(HOOK_REFUSAL), later, '', HOOK],
  ])('on its own: %s', async (_name, pushFails, fetch, gone, stays) => {
    const { fetches } = renderScreen(remoteOf('to-push', { fetch: first }), {
      pushFails,
      fetches: [first, fetch],
    });
    await push();
    await screen.findByText(gone || HOOK);
    comeBack();

    await waitFor(() => expect(fetches()).toBe(2));
    await waitFor(() => expect(gone && screen.queryByText(gone)).toBeFalsy());
    if (stays) {
      expect(await screen.findByText(stays)).toBeTruthy();
    }
  });

  it('keeps the push that started while it ran', async () => {
    const state = remoteOf('to-push', { fetch: first });
    const api = fakeBranchRemoteApi(state, { fetches: [first, later] });
    const answer = Promise.withResolvers<void>();
    const refusal = Promise.withResolvers<never>();
    let fetches = 0;
    let pushes = 0;
    renderScreen(state, undefined, {
      remote: {
        fetch: async (input) => {
          fetches += 1;
          await (fetches === 2 ? answer.promise : undefined);

          return api.fetch(input);
        },
        push: () => {
          pushes += 1;

          return pushes === 1
            ? Promise.reject(remoteRefusal(failed('auth'), 503) as Error)
            : refusal.promise;
        },
      },
    });
    await push();
    const auth = 'Git has no access to origin. Sign in and push again.';
    await screen.findByText(auth);
    comeBack();
    await waitFor(() => expect(fetches).toBe(2));
    await push();
    await screen.findByText('Pushing…');
    // The fetch is through once the state is read again.
    await act(async () => {
      answer.resolve();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    refusal.reject(remoteRefusal(HOOK_REFUSAL));

    expect(await screen.findByText(HOOK)).toBeTruthy();
  });
});

describe('Pull and merge', () => {
  const openDialog = async () => {
    const open = await screen.findByRole('button', { name: 'Pull and merge' });
    await waitFor(() => expect(open).toHaveProperty('disabled', false));
    fireEvent.click(open);

    return within(await screen.findByRole('dialog'));
  };

  it('is offered when the owner is back at once from clearing the files that held it', async () => {
    const update = fakeBranchUpdateApi(branchUpdateScenarios.behind());
    let held = true;
    renderScreen(
      remoteOf('diverged'),
      {},
      {
        update: {
          status: async (specId, signal, from) => {
            const status = await update.status(specId, signal, from);

            return held && from === 'upstream' && status.kind === 'preview'
              ? { ...status, preview: { ...status.preview, blockers: [UNCOMMITTED] } }
              : status;
          },
        },
      },
    );
    const open = await screen.findByRole('button', { name: 'Pull and merge' });
    expect(await screen.findByText('Commit or stash 1 file first.')).toBeTruthy();
    expect(open).toHaveProperty('disabled', true);

    // Seconds after the last read. No commit was made, so the checkout says nothing new.
    fireEvent.blur(window);
    held = false;
    fireEvent.focus(window);

    await waitFor(() => expect(open).toHaveProperty('disabled', false));
  });

  const confirmOf = (dialog: Awaited<ReturnType<typeof openDialog>>) =>
    dialog.getByRole('button', { name: 'Pull and merge' });

  it('keeps its dialog when the owner leaves and comes back while it merges', async () => {
    const update = fakeBranchUpdateApi(branchUpdateScenarios.behind());
    let merging = false;
    renderScreen(
      remoteOf('diverged'),
      {},
      {
        update: {
          status: (specId, signal, from) =>
            merging
              ? Promise.resolve(branchUpdateScenarios.updating())
              : update.status(specId, signal, from),
          update: () => {
            merging = true;

            return new Promise(() => undefined);
          },
        },
      },
    );
    const dialog = await openDialog();
    await waitFor(() => expect(confirmOf(dialog)).toHaveProperty('disabled', false));
    fireEvent.click(confirmOf(dialog));
    await waitFor(() => expect(merging).toBe(true));
    fireEvent.blur(window);
    fireEvent.focus(window);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('fetches again on focus once the merge is done, not under the open dialog', async () => {
    const update = fakeBranchUpdateApi(branchUpdateScenarios.behind());
    let state = remoteOf('diverged');
    let merged = false;
    const { fetches } = renderScreen(
      state,
      {},
      {
        remote: { state: () => Promise.resolve(state) },
        update: {
          // The remote's state is read first, so the panel goes before the merge has settled.
          status: (specId, signal, from) =>
            merged ? new Promise(() => undefined) : update.status(specId, signal, from),
          update: (specId, input) => {
            merged = true;
            state = remoteOf('to-push');

            return update.update(specId, input);
          },
        },
      },
    );
    const dialog = await openDialog();
    await waitFor(() => expect(confirmOf(dialog)).toHaveProperty('disabled', false));
    // The screen's own and the dialog's.
    expect(fetches()).toBe(2);
    comeBack();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetches()).toBe(2);

    fireEvent.click(confirmOf(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => {
      comeBack();
      expect(fetches()).toBe(3);
    });
  });

  it('holds the merge when its own fetch brings a blocker, and says how old the state is', async () => {
    const update = fakeBranchUpdateApi(branchUpdateScenarios.behind());
    let blocked = false;
    const remote = fakeBranchRemoteApi(remoteOf('diverged'));
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    let state = remoteOf('diverged');
    renderScreen(
      state,
      {},
      {
        remote: {
          state: () => Promise.resolve(state),
          fetch: (input) => {
            if (input.ifOlderThanSeconds === undefined) {
              blocked = true;
              state = remoteOf('diverged', { fetch: { at, failure: { kind: 'unreachable' } } });
            }

            return remote.fetch(input);
          },
        },
        update: {
          status: async (specId, signal, from) => {
            const status = await update.status(specId, signal, from);

            return blocked && status.kind === 'preview'
              ? { ...status, preview: { ...status.preview, blockers: [AGENT_TURN] } }
              : status;
          },
        },
      },
    );
    const dialog = await openDialog();

    expect(await dialog.findByText(/^Cannot reach origin\. Data from \S/u)).toBeTruthy();
    expect(dialog.getByText(en.git.branchUpdate.blockerAgent)).toBeTruthy();
    expect(confirmOf(dialog)).toHaveProperty('disabled', true);
  });
});
