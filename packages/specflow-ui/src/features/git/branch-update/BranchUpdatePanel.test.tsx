// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BranchUpdateErrorBody, BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import {
  SPEC_ID,
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
  limitStoppedSession,
  operationOf,
  readinessOf,
  type BranchUpdateCall,
} from './BranchUpdate.stories-support';
import { BranchUpdatePanel } from './BranchUpdatePanel';

afterEach(cleanup);

function renderPanel(
  status: BranchUpdateStatusView,
  refuse: Partial<Record<string, BranchUpdateErrorBody>> = {},
  unreadable = false,
  resolverSession?: SessionSnapshot,
) {
  stubLayoutApis();
  const calls: BranchUpdateCall[] = [];
  const api = fakeBranchUpdateApi(status, { refuse, calls });
  const services = branchUpdateServices(
    unreadable ? { ...api, status: () => Promise.reject(new Error('offline')) } : api,
    resolverSession,
  );
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <BranchUpdatePanel
            specId={SPEC_ID}
            sessions={[{ id: 'session-resolve-1', title: 'Resolve conflicts with main' }]}
            onOpenSession={() => undefined}
            onViewChanges={() => undefined}
            onOpenDocuments={() => undefined}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return calls;
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });

describe('BranchUpdatePanel', () => {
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
      operation: operationOf(),
      readiness: readinessOf(operationOf().conflicts, []),
    });
    fireEvent.click(await button('Resolve with agent'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: 'Resolve conflicts with main' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Start agent' }));

    expect(await screen.findByRole('button', { name: 'Stop agent' })).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      name: 'resolver',
      input: { session: { kind: 'reuse', sessionId: 'session-resolve-1' } },
    });
  });

  it('keeps a refused resolver start in its dialog, in the Engine words', async () => {
    renderPanel(
      {
        kind: 'operation',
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
    fireEvent.click(dialog.getByRole('radio', { name: 'Resolve conflicts with main' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Start agent' }));

    expect(await dialog.findByText('An agent Turn is running in this checkout.')).toBeTruthy();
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
});
