// @vitest-environment jsdom
import { QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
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
  MERGE_BASE,
  SPEC_ID,
  PROVIDERS,
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
  limitStoppedSession,
  operationOf,
  previewOf,
  statusOf,
  workingSession,
  readinessOf,
  type BranchUpdateCall,
} from './BranchUpdate.stories-support';
import { BranchUpdatePanel } from './BranchUpdatePanel';
import { branchUpdateKeys } from '../read-model';
import { ResolveWithAgentDialog, type ResolverSessionOption } from './ResolveWithAgentDialog';
import type { OpenBranchCommitChanges } from './CommitHistory';

afterEach(cleanup);

function renderPanel(
  status: BranchUpdateStatusView,
  refuse: Partial<Record<string, BranchUpdateErrorBody>> = {},
  unreadable = false,
  resolverSession?: SessionSnapshot | 'pending',
  cancel?: (control: { endTurn?: () => void }) => void,
  control: {
    endTurn?: () => void;
    stage?: (path: string) => void;
    moveTo?: (next: BranchUpdateStatusView) => void;
  } = {},
  changesAvailable = true,
  onOpenComparison?: OpenBranchCommitChanges,
  request: Pick<
    ComponentProps<typeof BranchUpdatePanel>,
    'updateRequested' | 'onUpdateAnswered'
  > = {},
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
          <BranchUpdatePanel
            specId={SPEC_ID}
            sessions={[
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
            ]}
            onOpenSession={() => undefined}
            onViewChanges={changesAvailable ? () => undefined : undefined}
            onOpenDocuments={() => undefined}
            onOpenComparison={onOpenComparison}
            {...request}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return calls;
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });

describe('BranchUpdatePanel', () => {
  it('offers Continue when the owner is back at once from resolving in the editor', async () => {
    const control: { moveTo?: (next: BranchUpdateStatusView) => void } = {};
    renderPanel(
      branchUpdateScenarios.conflicts(),
      undefined,
      undefined,
      undefined,
      undefined,
      control,
    );
    expect(await screen.findByText('6 merge conflicts')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();

    // Seconds after the last read, which is not old yet.
    fireEvent.blur(window);
    control.moveTo?.(branchUpdateScenarios.ready());
    fireEvent.focus(window);

    expect(await button('Continue')).toBeTruthy();
  });

  it('updates after the preview is confirmed and shows the conflicts the merge stopped on', async () => {
    const calls = renderPanel(branchUpdateScenarios.behind());
    fireEvent.click(await button('Update branch'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));

    expect(await screen.findByText('6 merge conflicts')).toBeTruthy();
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
      undefined,
      undefined,
      { updateRequested: true, onUpdateAnswered },
    );

    await waitFor(() => expect(onUpdateAnswered).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog') !== null).toBe(opens);
  });

  describe('a request to update while the page fetches', () => {
    /** The page's own fetch ends after the branch was read again. */
    async function fetchThatFinds(found: 'behind' | 'up-to-date') {
      stubLayoutApis();
      const onUpdateAnswered = vi.fn();
      const queryClient = createSpecFlowQueryClient();
      let status = branchUpdateScenarios['up-to-date']();
      const services = branchUpdateServices({
        ...fakeBranchUpdateApi(status),
        status: () => Promise.resolve(status),
      });
      const i18n = createSpecFlowI18n('en');
      const panel = (fetchingOnOpen: boolean) => (
        <QueryClientProvider client={queryClient}>
          <TestServicesRouterContext services={services}>
            <LocalizationProvider instance={i18n}>
              <BranchUpdatePanel
                specId={SPEC_ID}
                sessions={[]}
                onOpenSession={() => undefined}
                onOpenDocuments={() => undefined}
                remote={{
                  fetchingOnOpen,
                  diverged: false,
                  comparison: () => null,
                  onReview: () => undefined,
                  onDialogChange: () => undefined,
                }}
                updateRequested
                onUpdateAnswered={onUpdateAnswered}
              />
            </LocalizationProvider>
          </TestServicesRouterContext>
        </QueryClientProvider>
      );
      const { rerender } = render(panel(true));
      await waitFor(() => expect(document.querySelector('[data-branch-status]')).not.toBeNull());
      await waitFor(() =>
        expect(queryClient.getQueryData(branchUpdateKeys.status(SPEC_ID))).toBe(status),
      );
      expect(onUpdateAnswered).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();

      status = branchUpdateScenarios[found]();
      await act(() => queryClient.invalidateQueries());
      rerender(panel(false));
      await waitFor(() => expect(onUpdateAnswered).toHaveBeenCalledOnce());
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
      const onDialogChange = vi.fn();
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
              <BranchUpdatePanel
                specId={SPEC_ID}
                sessions={[]}
                onOpenSession={() => undefined}
                onOpenDocuments={() => undefined}
                remote={{
                  fetchingOnOpen: false,
                  diverged: false,
                  comparison: () => null,
                  onReview: () => undefined,
                  onDialogChange,
                }}
              />
            </LocalizationProvider>
          </TestServicesRouterContext>
        </QueryClientProvider>,
      );
      fireEvent.click(await button('Update branch'));
      const dialog = within(await screen.findByRole('dialog'));

      return {
        dialog,
        onDialogChange,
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
          await waitFor(() =>
            expect(document.querySelector('[data-branch-status]')?.textContent).toBeTruthy(),
          );
        },
      };
    }

    it('stays closed after an update of another window stopped and finished', async () => {
      const { reads, onDialogChange } = await openOver('behind');
      await reads(during('of-another-window', 'conflicts'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(onDialogChange).toHaveBeenLastCalledWith(false);

      await reads(branchUpdateScenarios['up-to-date']());
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('closes when another window left nothing to update', async () => {
      const { reads, onDialogChange } = await openOver('behind');
      await reads(branchUpdateScenarios['up-to-date']());
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(onDialogChange).toHaveBeenLastCalledWith(false);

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
      expect(await screen.findByText('6 merge conflicts')).toBeTruthy();
      await waitFor(() => expect(page.onDialogChange).toHaveBeenLastCalledWith(false));
      expect(screen.queryByRole('dialog')).toBeNull();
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
            <BranchUpdatePanel
              specId={SPEC_ID}
              sessions={[]}
              onOpenSession={() => undefined}
              onOpenDocuments={() => undefined}
            />
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );
    fireEvent.click(await button('Update branch'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Update branch' }));

    const steps = within(await dialog.findByRole('group', { name: 'Branch update progress' }));
    expect(steps.getByText('Comparing the branch with main again')).toBeTruthy();
    engine.stage = 'commit-initiated';
    expect(await steps.findByText('Creating the merge commit', {}, { timeout: 3000 })).toBeTruthy();
    expect(steps.getByText('Merged without conflicts')).toBeTruthy();

    // Completed, while the request still answers.
    engine.stage = 'completed';
    expect(await steps.findByText('Merge commit created', {}, { timeout: 3000 })).toBeTruthy();
    expect(steps.queryByText('Comparing the branch with main again')).toBeNull();
    // The progress does not read the branch.
    expect(status).toHaveBeenCalledOnce();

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
    expect(await screen.findByText('6 merge conflicts')).toBeTruthy();

    const ids = calls.map((call) => (call.input as { operationId: string }).operationId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('continues only after the review is confirmed, and a new readiness resets it', async () => {
    const calls = renderPanel(branchUpdateScenarios.ready());
    const continueButton = async () => (await button('Continue')) as HTMLButtonElement;
    const include = await screen.findByRole('checkbox', {
      name: 'Include src/Persistence/OutboxWriter.cs in the merge commit',
    });
    const reviewed = () => screen.getByRole('checkbox', { name: 'I reviewed the resolved files' });

    fireEvent.click(reviewed());
    // Outside changes still open: Continue waits for them.
    expect((await continueButton()).disabled).toBe(true);

    // Including a file changes what is reviewed: the confirmation is asked again.
    expect(reviewed().getAttribute('aria-checked')).toBe('true');
    fireEvent.click(include);
    await waitFor(() => expect(reviewed().getAttribute('aria-checked')).toBe('false'));
    expect((await continueButton()).disabled).toBe(true);

    fireEvent.click(reviewed());
    await waitFor(async () => expect((await continueButton()).disabled).toBe(false));
    fireEvent.click(await continueButton());

    expect(await screen.findByText('Updated with main.')).toBeTruthy();
    expect(calls).toEqual([
      {
        name: 'continue',
        input: {
          reviewFingerprint: '5'.repeat(64),
          include: ['src/Persistence/OutboxWriter.cs'],
          acceptedAsIs: [],
        },
      },
    ]);
  });

  it('offers Continue again after a reload once files are resolved locally, and not before', async () => {
    const operation = operationOf();
    const status = (resolved: readonly string[] | 'all'): BranchUpdateStatusView => ({
      kind: 'operation',
      canUpdate: true,
      canCompare: true,
      operation,
      readiness: readinessOf(operation.conflicts, resolved),
    });
    renderPanel(status([]));
    expect(await button('Resolve locally')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    cleanup();

    // A new page: nothing remembers that the owner chose Resolve locally.
    renderPanel(status('all'));
    expect(await button('Continue')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resolve locally' })).toBeNull();
    expect(await screen.findByText('Confirm your review to continue.')).toBeTruthy();
  });

  it('asks how to resolve while a file without markers is only as Git left it', async () => {
    const operation = operationOf();
    const [untouched] = operation.conflicts.filter(({ kind }) => kind === 'content');
    const readiness = readinessOf(operation.conflicts, [untouched!.path]);
    renderPanel({
      kind: 'operation',
      canUpdate: true,
      canCompare: true,
      operation,
      readiness: {
        ...readiness,
        conflicts: readiness.conflicts.map((conflict) => ({ ...conflict, edited: false })),
      },
    });

    expect(await button('Resolve locally')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it('drops an acceptance of a file staged since, so a refused Continue never blocks for good', async () => {
    const control: { stage?: (path: string) => void } = {};
    const calls = renderPanel(
      branchUpdateScenarios['choose-version'](),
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
    const continueButton = async () => (await button('Continue')) as HTMLButtonElement;
    const paths = [
      'docs/assets/sign-in-flow.png',
      'src/Identity/LegacyTokenStore.cs',
      'src/Identity/Providers/Saml/EnterpriseSamlProvider.cs',
    ];
    for (const path of paths) {
      fireEvent.click(await screen.findByRole('checkbox', { name: `Keep ${path} as Git left it` }));
    }

    expect(await screen.findByText('Confirm your review to continue.')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I reviewed the resolved files' }));
    await waitFor(async () => expect((await continueButton()).disabled).toBe(false));
    // Meanwhile the image is staged in the editor; the Continue is refused and the status read again.
    control.stage?.(paths[0]!);
    fireEvent.click(await continueButton());
    await waitFor(() =>
      expect(
        screen.queryByRole('checkbox', { name: `Keep ${paths[0]!} as Git left it` }),
      ).toBeNull(),
    );

    fireEvent.click(await screen.findByRole('checkbox', { name: 'I reviewed the resolved files' }));
    await waitFor(async () => expect((await continueButton()).disabled).toBe(false));
    fireEvent.click(await continueButton());
    expect(await screen.findByText('Updated with main.')).toBeTruthy();
    expect(calls.at(-1)).toMatchObject({
      name: 'continue',
      input: { acceptedAsIs: paths.slice(1) },
    });
  });

  it('continues past a binary, delete/modify or rename conflict only once its version is kept', async () => {
    const calls = renderPanel(branchUpdateScenarios['choose-version']());
    const continueButton = async () => (await button('Continue')) as HTMLButtonElement;
    expect(
      await screen.findByText('Choose a version of the 3 remaining files to continue.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I reviewed the resolved files' }));
    expect((await continueButton()).disabled).toBe(true);

    for (const path of [
      'docs/assets/sign-in-flow.png',
      'src/Identity/LegacyTokenStore.cs',
      'src/Identity/Providers/Saml/EnterpriseSamlProvider.cs',
    ]) {
      fireEvent.click(screen.getByRole('checkbox', { name: `Keep ${path} as Git left it` }));
    }

    // Keeping a version changes what was reviewed: once read again, the review is asked again.
    expect(await screen.findByText('Confirm your review to continue.')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I reviewed the resolved files' }));
    await waitFor(async () => expect((await continueButton()).disabled).toBe(false));
    fireEvent.click(await continueButton());

    expect(await screen.findByText('Updated with main.')).toBeTruthy();
    expect(calls[0]).toMatchObject({
      name: 'continue',
      input: {
        acceptedAsIs: [
          'docs/assets/sign-in-flow.png',
          'src/Identity/LegacyTokenStore.cs',
          'src/Identity/Providers/Saml/EnterpriseSamlProvider.cs',
        ],
      },
    });
  });

  it('confirms an abort that discards resolution edits and shows only what Abort verified', async () => {
    const calls = renderPanel(branchUpdateScenarios['blocked-markers']());
    fireEvent.click(await button('Abort…'));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText('Work lost: 4 files')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Abort update' }));

    expect(await screen.findByText('Update aborted.')).toBeTruthy();
    expect(
      screen.getByText('The merge was discarded. The branch is back at a1a1a1a.'),
    ).toBeTruthy();
    expect(screen.getByText('1 new file was left in place:')).toBeTruthy();
    expect(calls).toEqual([{ name: 'abort', input: { confirmDestructive: true } }]);

    // The branch is behind again: Update branch is offered under the note, which can be dismissed.
    expect(await button('Update branch')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByText('Update aborted.')).toBeNull());
  });

  it('offers Abort after an interruption only once Check again confirms the merge', async () => {
    const calls = renderPanel(branchUpdateScenarios.recovery());
    expect(((await button('Abort…')) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await button('Check again'));

    await waitFor(async () =>
      expect(((await button('Abort…')) as HTMLButtonElement).disabled).toBe(false),
    );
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
    fireEvent.click(await button('Advanced'));
    const openDialog = async () => {
      fireEvent.click(await button('Update from start point…'));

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
        outside: [{ path: 'notes.md', change: 'modified' }],
      },
    });
    fireEvent.click(await button('Abort…'));
    let dialog = within(await screen.findByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Abort update' }));

    dialog = within(await screen.findByRole('alertdialog'));
    expect(await dialog.findByTitle('src/Persistence/Inbox.cs')).toBeTruthy();
    expect(dialog.getByTitle('notes.md')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Abort update' }));

    expect(await screen.findByText('Update aborted.')).toBeTruthy();
    expect(calls).toEqual([
      { name: 'abort', input: { confirmDestructive: false } },
      { name: 'abort', input: { confirmDestructive: true } },
    ]);
  });

  it('sends Continue once however often it is pressed while it runs', async () => {
    const calls = renderPanel(branchUpdateScenarios.ready());
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: 'Include src/Persistence/OutboxWriter.cs in the merge commit',
      }),
    );
    expect(await screen.findByText('Confirm your review to continue.')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I reviewed the resolved files' }));
    const continueButton = (await button('Continue')) as HTMLButtonElement;
    await waitFor(() => expect(continueButton.disabled).toBe(false));
    fireEvent.click(continueButton);
    fireEvent.click(continueButton);
    expect(await screen.findByText('Updated with main.')).toBeTruthy();
    expect(calls.filter((call) => call.name === 'continue')).toHaveLength(1);
  });

  it('stops the agent: every action waits while it stops, then the merge is kept for review', async () => {
    renderPanel(branchUpdateScenarios.resolving(), {}, false, workingSession(), (control) =>
      control.endTurn?.(),
    );
    fireEvent.click(await button('Stop agent'));
    // Read at once: the agent of this test stops without a delay.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Stop agent' }).disabled).toBe(
      true,
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Stop agent & abort…' }).disabled,
    ).toBe(true);
    expect(screen.getByText('Stopping the agent. The actions return once it stops.')).toBeTruthy();

    expect(await screen.findByText('You stopped the agent.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
  });

  it('says when the stop could not be confirmed and offers to stop again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderPanel(branchUpdateScenarios.resolving(), {}, false, 'pending');
      fireEvent.click(await button('Stop agent'));
      await vi.advanceTimersByTimeAsync(31_000);
      expect(await screen.findByText('Couldn’t confirm that the agent stopped.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Stop agent again' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops the agent and aborts in one confirmation', async () => {
    const calls = renderPanel(branchUpdateScenarios.resolving());
    fireEvent.click(await button('Stop agent & abort…'));
    const dialog = within(await screen.findByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Stop agent & abort' }));

    expect(await screen.findByText('Update aborted.')).toBeTruthy();
    expect(calls).toEqual([
      {
        name: 'stopAndAbort',
        input: { requestId: expect.any(String) as unknown, confirmDestructive: true },
      },
    ]);
  });

  it('shows the status without actions to a reader who may not change the branch', async () => {
    renderPanel(branchUpdateScenarios['read-only']());

    expect(await screen.findByText(/updating it needs the permission/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update branch' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Advanced' })).toBeNull();
  });

  it('names uncommitted files with Open changes only where the Changes page is available', async () => {
    renderPanel(branchUpdateScenarios['behind-blocked']());
    expect(await button('Open changes')).toBeTruthy();
    cleanup();

    renderPanel(
      branchUpdateScenarios['behind-blocked'](),
      {},
      false,
      undefined,
      undefined,
      {},
      false,
    );
    expect(
      await screen.findByText(/3 uncommitted files\. Commit or stash them first\./u),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open changes' })).toBeNull();
  });

  it('says the status could not be read instead of checking forever', async () => {
    renderPanel(branchUpdateScenarios.behind(), {}, true);

    expect(await screen.findByText("Couldn't read the branch status.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update branch' })).toBeNull();
  });

  it('says why the resolver stopped when its Session shows a usage limit', async () => {
    renderPanel(
      branchUpdateScenarios['agent-limit'](),
      {},
      false,
      limitStoppedSession('2099-01-01T15:00:00.000Z'),
    );

    expect(await screen.findByText('The agent stopped.')).toBeTruthy();
    expect(screen.getByText(/usage limit/i)).toBeTruthy();
    expect(screen.queryByText('You stopped the agent.')).toBeNull();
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

    expect(await button('Continue')).toBeTruthy();
    // The Session's snapshot (the usage-limit outcome of another Turn) has answered by now.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText('The agent stopped.')).toBeNull();
  });

  describe('the comparisons with the integration branch (#428 B4)', () => {
    const compare = (status: BranchUpdateStatusView) => {
      const open = vi.fn<OpenBranchCommitChanges>();
      renderPanel(status, {}, false, undefined, undefined, {}, true, open);

      return open;
    };

    const branchChanges = 'View branch changes';
    const incomingChanges = 'View incoming changes';

    it('offers both sides when the branch is behind, each pinned to its commits', async () => {
      const preview = previewOf();
      const integration = preview.integration!;
      const open = compare(statusOf(preview));

      fireEvent.click(await button(branchChanges));
      fireEvent.click(await button(incomingChanges));

      expect(open.mock.calls.map(([target]) => target)).toEqual([
        {
          source: { kind: 'range', specId: SPEC_ID, base: MERGE_BASE, head: preview.head },
          identity: {
            kind: 'range',
            direction: 'branch',
            headRef: preview.branch,
            integration: integration.branch,
          },
        },
        {
          source: {
            kind: 'range',
            specId: SPEC_ID,
            base: MERGE_BASE,
            head: integration.commit,
          },
          identity: {
            kind: 'range',
            direction: 'incoming',
            headRef: integration.branch,
            integration: integration.branch,
          },
        },
      ]);
    });

    it('offers only the branch changes when the branch is ahead and up to date', async () => {
      compare(branchUpdateScenarios['up-to-date']());

      expect(await button(branchChanges)).toBeTruthy();
      expect(screen.queryByRole('button', { name: incomingChanges })).toBeNull();
    });

    it('offers nothing to compare when the branch is even with its integration branch', async () => {
      compare(
        statusOf(
          previewOf({
            relation: {
              ahead: 0,
              behind: 0,
              upToDate: true,
              mergeBase: MERGE_BASE,
              bothSides: { count: 0, paths: [] },
            },
          }),
        ),
      );

      expect(await screen.findByText(/up to date/iu)).toBeTruthy();
      expect(screen.queryByRole('button', { name: branchChanges })).toBeNull();
      expect(screen.queryByRole('button', { name: incomingChanges })).toBeNull();
    });

    it('offers no comparison while an update is in progress', async () => {
      compare(branchUpdateScenarios.conflicts());

      expect(await screen.findByText('6 merge conflicts')).toBeTruthy();
      expect(screen.queryByRole('button', { name: branchChanges })).toBeNull();
      expect(screen.queryByRole('button', { name: incomingChanges })).toBeNull();
    });

    it('offers no comparison to a reader without repository.view', async () => {
      compare({ ...branchUpdateScenarios.behind(), canCompare: false });

      expect(await button('Update branch')).toBeTruthy();
      expect(screen.queryByRole('button', { name: branchChanges })).toBeNull();
      expect(screen.queryByRole('button', { name: incomingChanges })).toBeNull();
    });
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
