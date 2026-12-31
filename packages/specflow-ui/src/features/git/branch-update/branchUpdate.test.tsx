// @vitest-environment jsdom
import { QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BranchUpdateErrorBody,
  BranchUpdateOperation,
  BranchUpdateStatusView,
} from '@nevo/specflow-contracts/specs';
import type { ProviderDescriptor, SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { specificationKeys } from '../../specs/read-model';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import {
  SPEC_ID,
  PROVIDERS,
  RepositoryScreenFixture,
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
  limitStoppedSession,
  operationOf,
  workingSession,
  readinessOf,
  type BranchUpdateCall,
} from './BranchUpdate.stories-support';
import { fakeBranchRemoteApi, remoteScenarios } from '../remote/remote.stories-support';
import type { RepositoryPageState } from '../repository';
import { reviewFiles } from '../repository/model/review';
import { ResolveWithAgentDialog, type ResolverSessionOption } from './ResolveWithAgentDialog';

const READ_FILES = 'Read every file';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const SESSIONS: readonly ResolverSessionOption[] = [
  {
    id: 'recent',
    title: 'Resolve conflicts with main',
    providerId: 'claude',
    modelId: 'claude-opus-4-7',
    effort: 'high',
  },
  {
    id: 'session-busy',
    title: 'Implementation',
    providerId: 'claude',
    modelId: 'claude-opus-4-7',
    status: 'active',
  },
];

const CHOSEN = { choice: 'accepted', left: 'included' } as const;

/**
 * In place of the diffs beside the page: the answer about one file that waits for a choice, and one press
 * that reads every file that is still to be read.
 */
function ReadEveryFile({ page: { model, update, mergeDiff } }: { page: RepositoryPageState }) {
  const files =
    model.merge && update.view?.kind === 'merge' ? reviewFiles(model.merge, update.view) : [];
  const shown = files.flatMap(({ item: path, state }) => {
    const content = state === 'ready' ? mergeDiff.shownOf(path) : undefined;

    return content === undefined ? [] : [{ path, shown: content }];
  });
  const isReadable =
    shown.length > 0 && shown.length === files.filter(({ state }) => state === 'ready').length;

  return (
    <>
      {files.map(({ show, item: path, state }) => {
        const content = mergeDiff.shownOf(path);
        if (show === 'outside' && state === 'reviewed') {
          return (
            <button key={path} type="button" onClick={() => update.actions.onInclude(path, false)}>
              {`Take back: ${path}`}
            </button>
          );
        }

        return state === 'choice' || state === 'left' ? (
          <button
            key={path}
            type="button"
            disabled={content === undefined}
            onClick={() =>
              update.actions.onReview([{ path, shown: content!, chosen: CHOSEN[state] }])
            }
          >
            {`Choose: ${path}`}
          </button>
        ) : null;
      })}
      <button type="button" disabled={!isReadable} onClick={() => update.actions.onReview(shown)}>
        {READ_FILES}
      </button>
    </>
  );
}

function renderPanel(
  status: BranchUpdateStatusView,
  refuse: Partial<Record<string, BranchUpdateErrorBody>> = {},
  unreadable = false,
  resolverSession?: SessionSnapshot | 'pending',
  cancel?: (control: { endTurn?: () => void }) => void,
  control: {
    endTurn?: () => void;
    stage?: (path: string) => void;
    write?: (path: string) => void;
    moveTo?: (next: BranchUpdateStatusView) => void;
  } = {},
  onUpdateAnswered?: () => void,
) {
  stubLayoutApis();
  const calls: BranchUpdateCall[] = [];
  const api = fakeBranchUpdateApi(status, { refuse, calls, control });
  const services = branchUpdateServices(
    unreadable ? { ...api, status: () => Promise.reject(new Error('offline')) } : api,
    resolverSession,
    cancel ? () => cancel(control) : undefined,
  );
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <RepositoryScreenFixture
            sessions={SESSIONS}
            beside={(page) => <ReadEveryFile page={page} />}
            {...(onUpdateAnswered ? { operation: 'update', onAnswered: onUpdateAnswered } : {})}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return calls;
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const stopped = () => screen.findByRole('heading', { name: 'Conflict with main' });
const FINISH = 'Finish merge';
const OUTSIDE = 'src/Persistence/OutboxWriter.cs';
/** Files of which a version is kept: a binary one, one deleted by a side, and a renamed one. */
const TO_KEEP = [
  'docs/assets/sign-in-flow.png',
  'src/Identity/LegacyTokenStore.cs',
  'src/Identity/Providers/Saml/EnterpriseSamlProvider.cs',
];
/** Answers about one file beside the page, as under its diff. */
const answer = async (path: string, how: 'Choose' | 'Take back' = 'Choose') => {
  const name = `${how}: ${path}`;
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name }));
};

/** Reads the files, once the page shows them as the merge has them. */
const review = async () => {
  const read = await screen.findByRole<HTMLButtonElement>('button', { name: READ_FILES });
  await waitFor(() => expect(read.disabled).toBe(false));
  fireEvent.click(read);
};

/** All resolved but for these files, of which a version has to be kept: {@link TO_KEEP}. */
const toChoose = (paths: readonly string[]): BranchUpdateStatusView => {
  const operation = operationOf();
  const rest = operation.conflicts.map(({ path }) => path).filter((path) => !paths.includes(path));

  return {
    kind: 'operation',
    canUpdate: true,
    canCompare: true,
    operation,
    readiness: readinessOf(operation.conflicts, rest),
  };
};

/** Every file is resolved, and nothing changed outside the conflict. */
const resolvedOperation = (): BranchUpdateStatusView => {
  const operation = operationOf();

  return {
    kind: 'operation',
    canUpdate: true,
    canCompare: true,
    operation,
    readiness: readinessOf(operation.conflicts, 'all'),
  };
};

describe('the branch update of the Branch page', () => {
  it('offers the next step when the owner is back at once from resolving in the editor', async () => {
    const control: { moveTo?: (next: BranchUpdateStatusView) => void } = {};
    renderPanel(
      branchUpdateScenarios.conflicts(),
      undefined,
      undefined,
      undefined,
      undefined,
      control,
    );
    expect(await stopped()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review files' })).toBeNull();

    // Seconds after the last read, which is not old yet.
    fireEvent.blur(window);
    control.moveTo?.(branchUpdateScenarios.ready());
    fireEvent.focus(window);

    expect(await button('Review files')).toBeTruthy();
  });

  it('updates after the preview is confirmed and shows the conflicts the merge stopped on', async () => {
    const calls = renderPanel(branchUpdateScenarios.behind());
    fireEvent.click(await button('Update branch'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));

    expect(await stopped()).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      name: 'update',
      input: { base: 'git', previewFingerprint: '1'.repeat(64) },
    });
  });

  it.each([
    ['behind', true],
    ['behind-blocked', false],
    ['read-only', false],
    ['conflicts', false],
  ] as const)('answers a request to update a branch that is %s', async (scenario, opens) => {
    const onUpdateAnswered = vi.fn();
    renderPanel(
      branchUpdateScenarios[scenario](),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      onUpdateAnswered,
    );

    await waitFor(() => expect(onUpdateAnswered).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog') !== null).toBe(opens);
  });

  describe('a request to update while the page fetches', () => {
    /** The page's own fetch ends after the branch was read once. */
    async function fetchThatFinds(found: 'behind' | 'up-to-date') {
      stubLayoutApis();
      const onUpdateAnswered = vi.fn();
      let status = branchUpdateScenarios['up-to-date']();
      const read = vi.fn(() => Promise.resolve(status));
      const fetched = Promise.withResolvers<void>();
      const remote = fakeBranchRemoteApi(remoteScenarios['in-sync'](), {
        fetches: [{ at: '2026-12-16T10:05:00.000Z' }],
      });
      const services = branchUpdateServices(
        { ...fakeBranchUpdateApi(status), status: read },
        undefined,
        undefined,
        { ...remote, fetch: (...input) => fetched.promise.then(() => remote.fetch(...input)) },
      );
      render(
        <QueryClientProvider client={createSpecFlowQueryClient()}>
          <TestServicesRouterContext services={services}>
            <LocalizationProvider instance={createSpecFlowI18n('en')}>
              <RepositoryScreenFixture
                sessions={[]}
                operation="update"
                onAnswered={onUpdateAnswered}
              />
            </LocalizationProvider>
          </TestServicesRouterContext>
        </QueryClientProvider>,
      );
      await waitFor(() => expect(read).toHaveBeenCalled());
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(onUpdateAnswered).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();

      status = branchUpdateScenarios[found]();
      await act(() => {
        fetched.resolve();

        return fetched.promise;
      });
      await waitFor(() => expect(onUpdateAnswered).toHaveBeenCalled());
    }

    it('opens the dialog once the fetch finds new commits', async () => {
      await fetchThatFinds('behind');
      expect(screen.getByRole('dialog', { name: 'Update branch?' })).toBeTruthy();
    });

    it('opens nothing when the branch is still up to date', async () => {
      await fetchThatFinds('up-to-date');
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('work of a merged pull request that main no longer has', () => {
    const openDialog = async (scenario: Parameters<typeof renderPanelOf>[0]) => {
      const calls = renderPanelOf(scenario);
      fireEvent.click(await button('Update branch'));

      return { calls, dialog: within(await screen.findByRole('dialog')) };
    };

    const renderPanelOf = (
      scenario: 'behind-merged' | 'taken-back' | 'taken-back-only-remove' | 'taken-back-warning',
    ) => renderPanel(branchUpdateScenarios[scenario]());

    it('is what the owner chooses: without a choice nothing is sent', async () => {
      const { calls, dialog } = await openDialog('taken-back');
      fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));
      expect(dialog.getByRole('alert').textContent).toBe('Choose what to do with these changes.');
      expect(calls).toHaveLength(0);

      fireEvent.click(dialog.getByRole('radio', { name: 'Keep them on the branch' }));
      fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));

      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.input).toMatchObject({ takenBack: 'keep' });
      expect(calls[0]?.input).not.toHaveProperty('confirmConsequences');
    });

    it('is removed with the consequences that has', async () => {
      const { calls, dialog } = await openDialog('taken-back-warning');
      expect(dialog.queryByText(/Updates Project Home/)).toBeNull();
      fireEvent.click(dialog.getByRole('radio', { name: 'Remove them from the branch too' }));
      expect(dialog.getByText(/Updates Project Home/)).toBeTruthy();
      fireEvent.click(dialog.getByRole('button', { name: 'Update and remove' }));

      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.input).toMatchObject({ takenBack: 'remove', confirmConsequences: true });
    });

    it('is asked again after an update that failed', async () => {
      renderPanel(branchUpdateScenarios['taken-back'](), {
        update: { error: 'Git is busy', code: 'BRANCH_UPDATE_BUSY' },
      });
      const open = async () => {
        fireEvent.click(await button('Update branch'));

        return within(await screen.findByRole('dialog'));
      };

      const first = await open();
      fireEvent.click(first.getByRole('radio', { name: 'Remove them from the branch too' }));
      fireEvent.click(first.getByRole('button', { name: 'Update and remove' }));
      expect(await screen.findByText('Git is busy')).toBeTruthy();

      const second = await open();
      expect(second.queryByRole('radio', { checked: true })).toBeNull();
    });

    it('is only removed when it cannot be kept', async () => {
      const { calls, dialog } = await openDialog('taken-back-only-remove');
      expect(dialog.queryByRole('radio')).toBeNull();
      expect(dialog.getByText(/To keep them, merge main in Git/)).toBeTruthy();
      fireEvent.click(dialog.getByRole('button', { name: 'Update and remove' }));

      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.input).toMatchObject({ takenBack: 'remove' });
    });

    it('is not asked about when main still has it', async () => {
      const { calls, dialog } = await openDialog('behind-merged');
      expect(dialog.queryByRole('radio')).toBeNull();
      fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));

      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.input).not.toHaveProperty('takenBack');
    });
  });

  describe('its open dialog, when the status shows an update', () => {
    const during = (operationId: string, stage: BranchUpdateOperation['stage']) =>
      ({
        kind: 'operation',
        operation: operationOf({ operationId, stage }),
        canUpdate: true,
        canCompare: true,
      }) as const;

    /** The dialog is open; `reads`: what the page finds when it reads the branch again. */
    async function openOver(scenario: 'behind' | 'taken-back') {
      stubLayoutApis();
      const queryClient = createSpecFlowQueryClient();
      let status: BranchUpdateStatusView = branchUpdateScenarios[scenario]();
      let answer: ((stage: 'completed' | 'conflicts') => void) | undefined;
      let sentId = '';
      const services = branchUpdateServices({
        ...fakeBranchUpdateApi(status),
        status: () => Promise.resolve(status),
        update: (_specId, { operationId }) => {
          sentId = operationId;

          return new Promise((resolve) => {
            answer = (stage) => resolve(during(operationId, stage));
          });
        },
      });
      render(
        <QueryClientProvider client={queryClient}>
          <TestServicesRouterContext services={services}>
            <LocalizationProvider instance={createSpecFlowI18n('en')}>
              <RepositoryScreenFixture sessions={[]} />
            </LocalizationProvider>
          </TestServicesRouterContext>
        </QueryClientProvider>,
      );
      fireEvent.click(await button('Update branch'));
      const dialog = within(await screen.findByRole('dialog'));

      return {
        dialog,
        sent: () => sentId,
        answer: (stage: 'completed' | 'conflicts') => answer?.(stage),
        /** The owner leaves the window and is back at once; the branch is `next` by then. */
        comesBackTo: async (next: BranchUpdateStatusView) => {
          status = next;
          fireEvent.blur(window);
          fireEvent.focus(window);
          await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        },
        reads: async (next: BranchUpdateStatusView) => {
          status = next;
          await act(() => queryClient.invalidateQueries());
          await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        },
      };
    }

    it('stays closed after an update of another window stopped and finished', async () => {
      const { reads } = await openOver('behind');
      await reads(during('of-another-window', 'conflicts'));
      expect(screen.queryByRole('dialog')).toBeNull();

      await reads(branchUpdateScenarios['up-to-date']());
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('closes when another window left nothing to update', async () => {
      const { reads } = await openOver('behind');
      await reads(branchUpdateScenarios['up-to-date']());
      expect(screen.queryByRole('dialog')).toBeNull();

      await reads(branchUpdateScenarios.behind());
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('asks again when opened after such an update was aborted', async () => {
      const { dialog, reads } = await openOver('taken-back');
      fireEvent.click(dialog.getByRole('radio', { name: 'Remove them from the branch too' }));
      await reads(during('of-another-window', 'conflicts'));
      await reads(branchUpdateScenarios['taken-back']());
      expect(screen.queryByRole('dialog')).toBeNull();

      fireEvent.click(await button('Update branch'));
      await screen.findByRole('radio', { name: 'Keep them on the branch' });
      expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    });

    it('is still there when the page reads its own update before that answers', async () => {
      const page = await openOver('behind');
      fireEvent.click(page.dialog.getByRole('button', { name: 'Update branch' }));
      await waitFor(() => expect(page.sent()).not.toBe(''));
      await page.reads(during(page.sent(), 'commit-initiated'));
      await page.reads(branchUpdateScenarios['up-to-date']());
      expect(screen.getByRole('dialog')).toBeTruthy();

      page.answer('completed');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('stays open under its own update when the owner leaves and comes back', async () => {
      const page = await openOver('behind');
      fireEvent.click(page.dialog.getByRole('button', { name: 'Update branch' }));
      await waitFor(() => expect(page.sent()).not.toBe(''));
      await page.comesBackTo(during(page.sent(), 'merge-initiated'));
      expect(screen.getByRole('dialog')).toBeTruthy();

      page.answer('completed');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('closes with the conflict its own update stopped on', async () => {
      const page = await openOver('behind');
      fireEvent.click(page.dialog.getByRole('button', { name: 'Update branch' }));
      await waitFor(() => expect(page.sent()).not.toBe(''));
      await page.reads(during(page.sent(), 'conflicts'));
      page.answer('conflicts');
      expect(await stopped()).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  it('shows the stage of the update while its request is in flight', async () => {
    stubLayoutApis();
    const preview = branchUpdateScenarios.behind();
    const api = fakeBranchUpdateApi(preview);
    const status = vi.fn(() => Promise.resolve(preview));
    const engine: { stage?: BranchUpdateOperation['stage'] } = {};
    let answer: (() => void) | undefined;
    let sentId = '';
    const services = branchUpdateServices({
      ...api,
      status,
      // The Engine reserves the update after its checks, and names its stage from then on.
      stage: (_specId, operationId) =>
        Promise.resolve({
          operationId,
          running: engine.stage !== undefined,
          ...(engine.stage === undefined ? {} : { stage: engine.stage }),
        }),
      update: (_specId, input) => {
        sentId = input.operationId;

        return new Promise((resolve) => {
          answer = () =>
            resolve({
              kind: 'operation',
              operation: operationOf({ operationId: sentId, stage: 'completed', conflicts: [] }),
            });
        });
      },
    });
    render(
      <QueryClientProvider client={createSpecFlowQueryClient()}>
        <TestServicesRouterContext services={services}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <RepositoryScreenFixture sessions={[]} />
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );
    fireEvent.click(await button('Update branch'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));

    const steps = within(await dialog.findByRole('group', { name: 'Branch update progress' }));
    const reads = status.mock.calls.length;
    expect(steps.getByRole('img', { name: 'Step 1 of 3: Checking the branch' })).toBeTruthy();
    engine.stage = 'commit-initiated';
    expect(
      await steps.findByRole(
        'img',
        { name: 'Step 3 of 3: Committing the merge' },
        { timeout: 3000 },
      ),
    ).toBeTruthy();

    // Completed, while the request still answers.
    engine.stage = 'completed';
    expect(await steps.findByRole('img', { name: 'Done, 3 of 3' }, { timeout: 3000 })).toBeTruthy();
    // The progress does not read the branch.
    expect(status).toHaveBeenCalledTimes(reads);

    act(() => answer?.());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('holds a stale preview until it is read again, then updates with a new id', async () => {
    const calls = renderPanel(branchUpdateScenarios.behind(), {
      update: { error: 'Stale', code: 'BRANCH_UPDATE_STALE' },
    });
    fireEvent.click(await button('Update branch'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));

    expect(await dialog.findByText('The branch changed since this preview.')).toBeTruthy();
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Update branch' }).disabled).toBe(
      true,
    );

    fireEvent.click(dialog.getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(
        dialog.getByRole<HTMLButtonElement>('button', { name: 'Update branch' }).disabled,
      ).toBe(false),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));
    expect(await stopped()).toBeTruthy();

    const ids = calls.map((call) => (call.input as { operationId: string }).operationId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  describe('the review of the files', () => {
    const finish = () => screen.getByRole<HTMLButtonElement>('button', { name: FINISH });
    const toReview = () => screen.findByRole('button', { name: 'Review files' });
    const readAgain = () => {
      fireEvent.blur(window);
      fireEvent.focus(window);
    };

    it('waits for the changes outside the conflict, and again when one is taken back', async () => {
      const calls = renderPanel(branchUpdateScenarios.ready());
      expect(
        await screen.findByRole('button', { name: /OutboxWriter\.cs.*To choose$/ }),
      ).toBeTruthy();
      // A file outside the conflict is not decided yet, and that comes first.
      expect(screen.queryByRole('button', { name: FINISH })).toBeNull();
      expect(screen.getByText(/Include or undo the changes outside the conflict/)).toBeTruthy();

      await answer(OUTSIDE);
      expect(await toReview()).toBeTruthy();
      expect(await screen.findByText(/^Reviewed: 1 of 7\./)).toBeTruthy();
      await review();
      await waitFor(() => expect(finish().disabled).toBe(false));

      await answer(OUTSIDE, 'Take back');
      expect(await toReview()).toBeTruthy();
      expect(screen.queryByRole('button', { name: FINISH })).toBeNull();
      await answer(OUTSIDE);
      await waitFor(() => expect(finish().disabled).toBe(false));
      fireEvent.click(finish());
      expect(await screen.findByText('Merged main.')).toBeTruthy();
      expect(calls).toEqual([
        {
          name: 'continue',
          input: {
            reviewFingerprint: '221'.repeat(64).slice(0, 64),
            include: ['src/Persistence/OutboxWriter.cs'],
            acceptedAsIs: [],
            reviewed: expect.arrayContaining([
              {
                path: 'src/Persistence/Inbox.cs',
                shown: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
              },
              { path: 'src/Identity/LegacyTokenStore.cs', shown: 'absent' },
              { path: 'src/Persistence/OutboxWriter.cs', shown: 'not-shown' },
            ]) as unknown,
          },
        },
      ]);
    });

    it('falls once somebody changes a resolved file, and names the file', async () => {
      const control: { write?: (path: string) => void } = {};
      renderPanel(resolvedOperation(), {}, false, undefined, undefined, control);
      await review();
      await waitFor(() => expect(finish().disabled).toBe(false));

      control.write?.('src/Persistence/Inbox.cs');
      readAgain();
      expect(
        await screen.findByText(/^Inbox\.cs changed after the review\. Review it again\./),
      ).toBeTruthy();
      expect(await toReview()).toBeTruthy();

      await review();
      await waitFor(() => expect(finish().disabled).toBe(false));
    });

    it('is asked for again when the Engine finds a later change, without an error', async () => {
      const control: { write?: (path: string) => void } = {};
      const calls = renderPanel(
        resolvedOperation(),
        {
          continue: {
            error: 'The reviewed files changed.',
            code: 'BRANCH_UPDATE_CONTINUE_BLOCKED',
            reason: 'review-stale',
          },
        },
        false,
        undefined,
        undefined,
        control,
      );
      await review();
      await waitFor(() => expect(finish().disabled).toBe(false));
      control.write?.('src/Persistence/Outbox.cs');
      fireEvent.click(finish());

      expect(
        await screen.findByText(/^Outbox\.cs changed after the review\. Review it again\./),
      ).toBeTruthy();
      expect(screen.queryByText('The reviewed files changed.')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(calls).toHaveLength(1);

      await review();
      await waitFor(() => expect(finish().disabled).toBe(false));
      fireEvent.click(finish());
      expect(await screen.findByText('Merged main.')).toBeTruthy();
      expect(calls.at(-1)).toMatchObject({ input: { reviewFingerprint: '7'.repeat(64) } });
    });
  });

  it('offers to finish after a reload once the files are resolved, and not before', async () => {
    renderPanel(branchUpdateScenarios.conflicts());
    expect(await button('Resolve with agent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: FINISH })).toBeNull();
    // What to do is said, with no button for it.
    expect(screen.getByText(/^To resolve: \d of \d files, versions to choose: \d\.$/)).toBeTruthy();
    cleanup();

    renderPanel(resolvedOperation());
    expect(await button('Review files')).toBeTruthy();
    expect(await screen.findByText(/^Reviewed: 0 of 6\./)).toBeTruthy();
    await review();
    expect(await button(FINISH)).toBeTruthy();
  });

  it('drops an acceptance of a file staged since, so a refused Continue never blocks for good', async () => {
    const paths = TO_KEEP.slice(0, 2);
    const control: { stage?: (path: string) => void } = {};
    const calls = renderPanel(
      toChoose(paths),
      {
        continue: {
          error: 'The index changed while the merge commit was prepared.',
          code: 'BRANCH_UPDATE_CONTINUE_BLOCKED',
          reason: 'review-stale',
        },
      },
      false,
      undefined,
      undefined,
      control,
    );
    const continueButton = async () => (await button(FINISH)) as HTMLButtonElement;
    for (const path of paths) {
      await answer(path);
    }

    await review();
    await waitFor(async () => expect((await continueButton()).disabled).toBe(false));
    // Meanwhile the image is staged in the editor; the Continue is refused and the status read again.
    control.stage?.('docs/assets/sign-in-flow.png');
    fireEvent.click(await continueButton());

    // The files are the ones that were read: the Engine says why, and nothing is asked again.
    expect(await screen.findByText(/^The index changed while/)).toBeTruthy();
    await waitFor(async () => expect((await continueButton()).disabled).toBe(false));
    fireEvent.click(await continueButton());
    expect(await screen.findByText('Merged main.')).toBeTruthy();
    expect(calls.at(-1)).toMatchObject({
      name: 'continue',
      input: {
        acceptedAsIs: ['src/Identity/LegacyTokenStore.cs'],
      },
    });
  });

  it.each([
    ['a binary or a delete/modify', TO_KEEP.slice(0, 2), /^Decide about 2 files first/],
    ['a rename', TO_KEEP.slice(2), /^Decide about 1 file first/],
  ])('continues past %s conflict only once its version is kept', async (_what, paths, first) => {
    const calls = renderPanel(toChoose(paths));
    const continueButton = async () => (await button(FINISH)) as HTMLButtonElement;
    expect(await screen.findByText(first)).toBeTruthy();
    expect(screen.queryByRole('button', { name: FINISH })).toBeNull();

    for (const path of paths) {
      await answer(path);
    }

    expect(await screen.findByText(/^Reviewed: \d of 6\./)).toBeTruthy();
    await review();
    await waitFor(async () => expect((await continueButton()).disabled).toBe(false));
    fireEvent.click(await continueButton());

    expect(await screen.findByText('Merged main.')).toBeTruthy();
    expect(calls[0]).toMatchObject({
      name: 'continue',
      input: { acceptedAsIs: paths },
    });
  });

  it('confirms an abort that discards resolution edits and says what Abort verified', async () => {
    const calls = renderPanel(branchUpdateScenarios['blocked-markers']());
    fireEvent.click(await button('Abort merge…'));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText('The resolution of 4 files is lost:')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Abort merge' }));

    expect(
      await screen.findByText('Merge of main aborted. The branch is back at a1a1a1a.'),
    ).toBeTruthy();
    expect(calls).toEqual([{ name: 'abort', input: { confirmDestructive: true } }]);
    // The branch is behind again.
    expect(await button('Update branch')).toBeTruthy();
  });

  it('offers Abort after an interruption only once Check again confirms the merge', async () => {
    const calls = renderPanel(branchUpdateScenarios.recovery());
    const check = await button('Check again');
    expect(screen.queryByRole('button', { name: 'Abort merge…' })).toBeNull();
    fireEvent.click(check);

    expect(await button('Abort merge…')).toBeTruthy();
    expect(calls.map((call) => call.name)).toEqual(['recover']);
  });

  it('starts the resolver in an existing Session of the Specification', async () => {
    const calls = renderPanel({
      kind: 'operation',
      canUpdate: true,
      canCompare: true,
      operation: operationOf(),
      readiness: readinessOf(operationOf().conflicts, []),
    });
    fireEvent.click(await button('Resolve with agent'));
    const dialog = within(await screen.findByRole('dialog'));
    // First which kind of Session; the names of the existing ones appear only under that choice.
    const kinds = within(dialog.getByRole('radiogroup', { name: 'Session' }));
    expect(kinds.getAllByRole('radio').map((kind) => kind.textContent)).toEqual([
      'New session',
      'Existing session',
    ]);
    expect(dialog.queryByText('Resolve conflicts with main')).toBeNull();
    fireEvent.click(kinds.getByRole('radio', { name: 'Existing session' }));
    const sessions = within(dialog.getByRole('radiogroup', { name: 'Existing session' }));
    expect(
      sessions
        .getByRole('radio', { name: 'Resolve conflicts with main' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    // A Session where a Turn runs now is shown with why, never as a choice.
    expect(
      sessions.getByRole<HTMLButtonElement>('radio', { name: 'Implementation' }).disabled,
    ).toBe(true);
    expect(sessions.getByText(/An agent is working in this session/u)).toBeTruthy();
    // Continuing a Session keeps its agent, model and effort, shown as Run with agent shows them.
    expect(await dialog.findByText('Opus 4.7 · high')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Start agent' }));

    expect(await screen.findByRole('button', { name: 'Stop agent' })).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      name: 'resolver',
      input: { session: { kind: 'reuse', sessionId: 'recent' } },
    });
  });

  it('keeps a refused resolver start in its dialog, in the Engine words', async () => {
    renderPanel(
      {
        kind: 'operation',
        canUpdate: true,
        canCompare: true,
        operation: operationOf(),
        readiness: readinessOf(operationOf().conflicts, []),
      },
      {
        resolver: {
          error: 'Busy',
          code: 'BRANCH_UPDATE_BUSY',
          message: 'An agent Turn is running in this checkout.',
        },
      },
    );
    fireEvent.click(await button('Resolve with agent'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: 'Existing session' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Start agent' }));

    expect(await dialog.findByText('An agent Turn is running in this checkout.')).toBeTruthy();
  });

  it('binds the start-point assertion to the preview and asks for it again on every opening', async () => {
    const calls = renderPanel(branchUpdateScenarios['behind-advanced']());
    fireEvent.click(await button('Repository details'));
    const openDialog = async () => {
      fireEvent.click(await button('Update from the start point…'));

      return within(await screen.findByRole('dialog'));
    };

    let dialog = await openDialog();
    const confirm = () =>
      dialog.getByRole<HTMLButtonElement>('button', { name: 'Update from start point' });
    expect(confirm().disabled).toBe(true);
    fireEvent.click(dialog.getByRole('checkbox'));
    expect(confirm().disabled).toBe(false);
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    dialog = await openDialog();
    expect(confirm().disabled).toBe(true);
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(confirm());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      name: 'update',
      input: {
        base: 'start-point',
        previewFingerprint: '1'.repeat(64),
        confirmStartPointIntegrated: expect.stringMatching(/^c3/u) as unknown,
      },
    });
  });

  it('keeps Abort open on confirmation-required, lists what the Engine named, then confirms', async () => {
    const calls = renderPanel(branchUpdateScenarios.conflicts(), {
      abort: {
        error: 'Confirm',
        code: 'BRANCH_UPDATE_ABORT_BLOCKED',
        reason: 'confirmation-required',
        resolved: ['src/Persistence/Inbox.cs'],
        outside: [{ path: 'notes.md', change: 'modified', present: true }],
      },
    });
    fireEvent.click(await button('Abort merge…'));
    let dialog = within(await screen.findByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Abort merge' }));

    dialog = within(await screen.findByRole('alertdialog'));
    expect(await dialog.findByTitle('src/Persistence/Inbox.cs')).toBeTruthy();
    expect(dialog.getByTitle('notes.md')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Abort merge' }));

    expect(await screen.findByText(/^Merge of main aborted/)).toBeTruthy();
    expect(calls).toEqual([
      { name: 'abort', input: { confirmDestructive: false } },
      { name: 'abort', input: { confirmDestructive: true } },
    ]);
  });

  it('sends Continue once however often it is pressed while it runs', async () => {
    const calls = renderPanel(resolvedOperation());
    await review();
    const continueButton = (await button(FINISH)) as HTMLButtonElement;
    await waitFor(() => expect(continueButton.disabled).toBe(false));
    fireEvent.click(continueButton);
    fireEvent.click(continueButton);
    expect(await screen.findByText('Merged main.')).toBeTruthy();
    expect(calls.filter((call) => call.name === 'continue')).toHaveLength(1);
  });

  it('stops the agent: the page says so until it stops, then the merge is kept', async () => {
    renderPanel(branchUpdateScenarios.resolving(), {}, false, workingSession(), (control) =>
      control.endTurn?.(),
    );
    fireEvent.click(await button('Stop agent'));
    // Read at once: the agent of this test stops without a delay.
    expect(screen.getByText('Stopping the agent…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop agent' })).toBeNull();

    expect(
      await screen.findByText('Agent stopped. Its changes are still in the files.'),
    ).toBeTruthy();
    expect(await button('Resolve with agent')).toBeTruthy();
  });

  it('says when the stop could not be confirmed and offers to stop again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderPanel(branchUpdateScenarios.resolving(), {}, false, 'pending');
      fireEvent.click(await button('Stop agent'));
      await vi.advanceTimersByTimeAsync(31_000);
      expect(await screen.findByText(/^It is not known whether the agent stopped/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Stop again' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops the agent and aborts in one confirmation', async () => {
    const calls = renderPanel(branchUpdateScenarios.resolving());
    fireEvent.click(await button('Stop agent and abort merge…'));
    const dialog = within(await screen.findByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Stop and abort' }));

    expect(await screen.findByText(/^Merge of main aborted/)).toBeTruthy();
    expect(calls).toEqual([
      {
        name: 'stopAndAbort',
        input: { requestId: expect.any(String) as unknown, confirmDestructive: true },
      },
    ]);
  });

  it('says why a reader may not update the branch', async () => {
    renderPanel(branchUpdateScenarios['read-only']());

    const update = await button('Update branch');
    expect(update).toHaveProperty('disabled', true);
    expect(
      screen.getByText(
        /You don't have the right to update the branch|You can only view this page/u,
      ),
    ).toBeTruthy();
    fireEvent.click(await button('Repository details'));
    expect(screen.queryByRole('button', { name: 'Update from the start point…' })).toBeNull();
  });

  it('says that uncommitted files hold the update', async () => {
    renderPanel(branchUpdateScenarios['behind-blocked']());

    expect(await screen.findByText('Commit or stash 3 files first.')).toBeTruthy();
    expect(await button('Update branch')).toHaveProperty('disabled', true);
  });

  it('says the branch could not be read instead of checking forever', async () => {
    renderPanel(branchUpdateScenarios.behind(), {}, true);

    expect(await screen.findByText("Couldn't read the repository.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update branch' })).toBeNull();
  });

  it('says why the resolver stopped when its Session shows a usage limit', async () => {
    renderPanel(
      branchUpdateScenarios['agent-limit'](),
      {},
      false,
      limitStoppedSession('2099-01-01T15:00:00.000Z'),
    );

    expect(
      await screen.findByText(/usage limit.* The agent's changes are still in the files\./i),
    ).toBeTruthy();
  });

  it("names no stop reason from a Turn other than the resolver's on this update", async () => {
    const open = branchUpdateScenarios['agent-limit']();
    if (open.kind !== 'operation') {
      throw new Error('An open update is expected.');
    }

    const later = {
      ...open,
      operation: {
        ...open.operation,
        resolvers: open.operation.resolvers.map((record) => ({ ...record, turnId: 'turn-later' })),
      },
    };
    renderPanel(later, {}, false, limitStoppedSession('2099-01-01T15:00:00.000Z'));

    expect(await stopped()).toBeTruthy();
    // The Session's snapshot (the usage-limit outcome of another Turn) has answered by now.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText(/usage limit/i)).toBeNull();
  });
});

describe('ResolveWithAgentDialog: the chosen Session', () => {
  const chosen: ResolverSessionOption = {
    id: 'chosen',
    title: 'Resolve conflicts with main',
    providerId: 'claude',
    modelId: 'claude-opus-4-7',
    lastActivityAt: '2026-12-20T10:00:00Z',
  };
  const other: ResolverSessionOption = {
    ...chosen,
    id: 'other',
    title: 'Implementation',
    lastActivityAt: '2026-12-19T10:00:00Z',
  };

  /** Opens the dialog, chooses Existing session, then shows it another list of Sessions. */
  function chooseExisting(
    sessions: readonly ResolverSessionOption[],
    held?: ProviderDescriptor['startHeld'],
  ) {
    stubLayoutApis();
    const onStart = vi.fn();
    const services = branchUpdateServices(fakeBranchUpdateApi(branchUpdateScenarios.behind()));
    if (held) {
      services.managedSessionsApi.providers = () =>
        Promise.resolve({
          items: PROVIDERS.map((provider) =>
            provider.providerId === 'claude' ? { ...provider, startHeld: held } : provider,
          ),
        });
    }

    const client = createSpecFlowQueryClient();
    const view = (list: readonly ResolverSessionOption[]) => (
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={services}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <ResolveWithAgentDialog
              open
              specId={SPEC_ID}
              count={2}
              sessions={list}
              pending={false}
              onCancel={() => undefined}
              onStart={onStart}
            />
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>
    );
    const { rerender } = render(view(sessions));
    fireEvent.click(screen.getByRole('radio', { name: 'Existing session' }));

    return {
      client,
      onStart,
      show: (list: readonly ResolverSessionOption[]) => rerender(view(list)),
    };
  }

  const checked = (name: string) =>
    screen.getByRole('radio', { name }).getAttribute('aria-checked') === 'true';
  const start = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start agent' });

  it.each([
    [
      'a turn starts in it',
      [{ ...chosen, status: 'active' }, other],
      /An agent is working in this session\.$/u,
    ],
    ['it is removed', [other], /This session no longer exists/u],
    ['it was the only one and is removed', [], /This session no longer exists/u],
  ])('stays chosen and cannot start when %s', (_, next, why) => {
    const { onStart, show } = chooseExisting([chosen, other]);
    expect(checked(chosen.title)).toBe(true);
    expect(start().disabled).toBe(false);

    show(next);
    expect(checked('Existing session')).toBe(true);
    expect(screen.getAllByText(chosen.title).length).toBeGreaterThan(0);
    expect(screen.getByText(why)).toBeTruthy();
    expect(start().disabled).toBe(true);
    fireEvent.click(start());
    expect(onStart).not.toHaveBeenCalled();
  });

  it.each([
    [{ cause: 'provider-limit' as const, until: '2099-01-01T10:00:00Z' }, /Start blocked by limit/],
    [{}, /Unavailable now/],
  ])('starts nothing in a Session of a held provider: %o', async (held, why) => {
    const { onStart } = chooseExisting([chosen, other], held);

    expect((await screen.findAllByText(why)).length).toBeGreaterThan(0);
    await waitFor(() => expect(start().disabled).toBe(true));
    fireEvent.click(start());
    expect(onStart).not.toHaveBeenCalled();
  });

  it('can start again when the turn ends, and in another Session once the owner picks it', () => {
    const { onStart, show } = chooseExisting([chosen, other]);
    show([{ ...chosen, status: 'active' }, other]);
    show([chosen, other]);
    expect(start().disabled).toBe(false);

    show([other]);
    fireEvent.click(screen.getByRole('radio', { name: other.title }));
    fireEvent.click(start());
    expect(onStart).toHaveBeenCalledWith({ session: { kind: 'reuse', sessionId: 'other' } });
  });

  it('reads the Sessions again when the owner comes back to the tab', () => {
    const { client } = chooseExisting([chosen, other]);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    act(() => focusManager.onFocus());
    expect(invalidate).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: specificationKeys.detail(SPEC_ID) }),
    );
  });

  it('stays in the list when newer Sessions would take its place', () => {
    const { show } = chooseExisting([chosen, other]);
    const newer = ['a', 'b'].map((id) => ({
      ...other,
      id,
      title: `Newer ${id}`,
      lastActivityAt: '2026-12-22T10:00:00Z',
    }));
    show([chosen, other, ...newer]);
    expect(checked(chosen.title)).toBe(true);
    expect(start().disabled).toBe(false);
  });
});
