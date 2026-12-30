// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CheckoutGitState, DocumentOperationStatus } from '@nevo/specflow-contracts/documents';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { refusal } from '../../tasks/authoring/authoring.test-support';
import type { DocumentCommitsApi } from '../api';
import { documentTreeKeys } from '../read-model/queries';
import { FailedDocumentCommits } from './FailedDocumentCommits';
import {
  OPERATION,
  SPEC,
  UNMARKED,
  failedOperations,
  failedStatus,
  operationRow,
  failedTree,
  recoveryStatus,
} from './failedCommits.stories-support';

afterEach(cleanup);

const never = () => new Promise<never>(() => undefined);

type Calls = {
  readonly [Name in keyof DocumentCommitsApi]: Mock<DocumentCommitsApi[Name]>;
};

function renderCommits(
  status: DocumentOperationStatus,
  api: Partial<Calls> = {},
  git: () => Promise<CheckoutGitState> = never,
  client = createSpecFlowQueryClient(),
): Calls {
  stubLayoutApis();
  const calls: Calls = {
    failedOperations: vi.fn(() =>
      Promise.resolve(failedOperations(status.commit.recoveryRequired === true)),
    ),
    status: vi.fn(() => Promise.resolve(status)),
    retry: vi.fn(never),
    abandon: vi.fn(never),
    recover: vi.fn(never),
    ...api,
  };
  const commitsApi: DocumentCommitsApi = {
    failedOperations: (...args) => calls.failedOperations(...args),
    status: (...args) => calls.status(...args),
    retry: (...args) => calls.retry(...args),
    abandon: (...args) => calls.abandon(...args),
    recover: (...args) => calls.recover(...args),
  };
  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext
        services={createSpecFlowAppServices({
          checkoutGitApi: { state: git, commit: vi.fn(never) },
        })}
      >
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <FailedDocumentCommits
            specId={SPEC}
            tree={failedTree(status.commit.recoveryRequired === true)}
            commitsApi={commitsApi}
          />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return calls;
}

function openMenu(): HTMLElement {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More actions for this commit' }), {
    key: 'Enter',
  });
  const menu = document.querySelector<HTMLElement>('[role="menu"]');
  expect(menu).not.toBeNull();

  return menu!;
}

const items = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent);

describe('FailedDocumentCommits', () => {
  it('leads with Retry commit and retries the failed operation', async () => {
    const api = renderCommits(failedStatus(), {
      retry: vi.fn(() => Promise.resolve(failedStatus())),
    });

    expect(await screen.findByText('A document commit failed')).toBeTruthy();
    expect(screen.getByText('requirements.md')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry commit' }));
    await waitFor(() => expect(api.retry).toHaveBeenCalledWith(SPEC, OPERATION));
    // Retry is the button; the menu holds only the other action, never the primary again.
    expect(items(openMenu())).toEqual(['Abandon commit…']);
  });

  it('ends a retry with its answer and waits with the next one until the tree is read', async () => {
    const client = createSpecFlowQueryClient();
    client.setQueryData(documentTreeKeys.tree(SPEC), 'before the retry');
    renderCommits(
      failedStatus(),
      { retry: vi.fn(() => Promise.resolve(failedStatus())) },
      never,
      client,
    );
    const retry = await screen.findByRole<HTMLButtonElement>('button', { name: 'Retry commit' });
    fireEvent.click(retry);
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute('aria-busy')).toBeNull();

    client.setQueryData(documentTreeKeys.tree(SPEC), 'after it');
    await waitFor(() => expect(retry.disabled).toBe(false));
  });

  it('names the unfinished merge in place of Retry commit; Abandon commit stays', async () => {
    renderCommits(failedStatus(), {}, () =>
      Promise.resolve({
        git: 'on',
        canCommit: true,
        canViewWorktree: true,
        branch: 'feature/sign-in',
        revision: 'r1',
        files: [],
        operation: { kind: 'merge', startedBy: 'git' },
        attempts: [],
        waits: { commit: 'git-operation-in-progress', close: 'git-operation-in-progress' },
      }),
    );

    expect(await screen.findByText(/Merge in progress/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open repository' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
    expect(items(openMenu())).toEqual(['Abandon commit…']);
  });

  it('abandons only after a confirmation that states the consequences', async () => {
    const api = renderCommits(failedStatus({ batchMembers: [OPERATION, 'op-2', 'op-3'] }), {
      abandon: vi.fn(() => Promise.resolve(failedStatus())),
    });
    await screen.findByRole('button', { name: 'Retry commit' });
    const menu = openMenu();
    const abandon = within(menu).getByRole('menuitem', { name: 'Abandon commit…' });
    expect(abandon.getAttribute('data-tone')).toBe('danger');
    fireEvent.click(abandon);

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Abandon this commit?')).toBeTruthy();
    expect(within(dialog).getByText(/The files stay saved exactly as they are/)).toBeTruthy();
    expect(
      within(dialog).getByText('2 other changes share this commit and are abandoned with it.'),
    ).toBeTruthy();
    expect(within(dialog).getByText(/closing the specification is refused/)).toBeTruthy();
    expect(api.abandon).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Abandon commit' }));
    await waitFor(() => expect(api.abandon).toHaveBeenCalledWith(SPEC, OPERATION));
  });

  it('offers nothing it may not do: a viewer sees the actions disabled with the reason', async () => {
    const notPermitted = { available: false, reason: 'not-permitted' } as const;
    const api = renderCommits(
      failedStatus({
        actions: { retry: notPermitted, abandon: notPermitted, recover: { available: false } },
      }),
    );

    await screen.findByRole('button', { name: 'More actions for this commit' });
    expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
    const menu = openMenu();
    for (const name of ['Retry commit', 'Abandon commit…']) {
      const item = within(menu).getByRole('menuitem', { name: new RegExp(name) });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      expect(item.textContent).toContain('Needs permission to manage this specification');
      fireEvent.click(item);
    }

    expect(screen.queryByRole('alertdialog')).toBeNull();
    // The body says who can act, not what to press.
    expect(screen.queryByText(/Fix the cause, then Retry commit/)).toBeNull();
    expect(screen.getByText(/Someone who may manage this specification can retry/)).toBeTruthy();
    expect(api.retry).not.toHaveBeenCalled();
    expect(api.abandon).not.toHaveBeenCalled();
  });

  it('offers no abandon when the Engine does not allow it, not even disabled', async () => {
    renderCommits(
      failedStatus({
        actions: {
          retry: { available: true },
          abandon: { available: false },
          recover: { available: false },
        },
      }),
    );

    await screen.findByRole('button', { name: 'Retry commit' });
    // No reason to give: no disabled item without its second line, so no menu at all.
    expect(screen.queryByRole('button', { name: 'More actions for this commit' })).toBeNull();
  });

  it('lists an operation of the Specification that the tree marks nothing for', async () => {
    const deleted = failedStatus({ operationId: UNMARKED, action: 'delete', documentIds: [] });
    const api = renderCommits(failedStatus(), {
      failedOperations: vi.fn(() =>
        Promise.resolve(failedOperations(false, [operationRow(UNMARKED, { action: 'delete' })])),
      ),
      status: vi.fn((_spec: string, operationId: string) =>
        Promise.resolve(operationId === UNMARKED ? deleted : failedStatus()),
      ),
    });

    expect(
      await screen.findByText(/The documents of this change are no longer in the tree/),
    ).toBeTruthy();
    expect(screen.getAllByText('A document commit failed')).toHaveLength(2);
    await waitFor(() => expect(api.status).toHaveBeenCalledWith(SPEC, UNMARKED, expect.anything()));
  });

  it('says that failed commits are not listed when the list names none of this Specification', async () => {
    const other = { items: [operationRow('other', { subject: { specId: 'passkeys-spike' } })] };
    const api = renderCommits(failedStatus(), {
      failedOperations: vi.fn(() => Promise.resolve({ ...failedOperations(), ...other })),
    });

    expect(
      await screen.findByText(/Not every failed commit of this specification is listed here/),
    ).toBeTruthy();
    expect(screen.getByText(/nevo-specflow specs documents status/)).toBeTruthy();
    expect(api.failedOperations).toHaveBeenCalledWith(SPEC, expect.anything());
    expect(api.status).not.toHaveBeenCalled();
  });

  it('says that an interrupted write is the operator’s, with no action', async () => {
    renderCommits(
      recoveryStatus({
        stage: 'files-writing',
        actions: {
          retry: { available: false },
          abandon: { available: false },
          recover: { available: false, reason: 'operator-takeover' },
        },
      }),
    );

    expect(await screen.findByText('A document write was interrupted')).toBeTruthy();
    expect(screen.getByText(/specs documents recover --confirmed-stopped/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resume commit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for this commit' })).toBeNull();
  });

  it('offers the recover choices when the commit needs recovery', async () => {
    const api = renderCommits(recoveryStatus(), {
      recover: vi.fn(() => Promise.resolve(recoveryStatus())),
    });

    expect(await screen.findByText('A document commit needs recovery')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume commit' }));
    await waitFor(() => expect(api.recover).toHaveBeenCalledWith(SPEC, OPERATION, 'resume'));

    const menu = openMenu();
    expect(items(menu)).toEqual(['Adopt existing commit', 'Abandon commit…']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Adopt existing commit' }));
    await waitFor(() => expect(api.recover).toHaveBeenCalledWith(SPEC, OPERATION, 'adopt'));

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Abandon commit…' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Abandon commit' }));
    await waitFor(() => expect(api.recover).toHaveBeenCalledWith(SPEC, OPERATION, 'abandon'));
    expect(api.abandon).not.toHaveBeenCalled();
  });

  it('says why a recovery was refused, by its code', async () => {
    renderCommits(recoveryStatus(), {
      recover: vi.fn(() =>
        Promise.reject(
          refusal('DOCUMENT_RECOVERY_REQUIRED', 409, { cause: 'recovery-unresolved' }),
        ),
      ),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume commit' }));
    expect(
      await screen.findByText(/The repository does not show whether this commit was made/),
    ).toBeTruthy();
  });

  it('tells a record SpecFlow cannot use apart from an unresolved recovery', async () => {
    renderCommits(recoveryStatus(), {
      recover: vi.fn(() =>
        Promise.reject(refusal('DOCUMENT_RECOVERY_REQUIRED', 409, { cause: 'journal-corrupt' })),
      ),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Resume commit' }));
    expect(await screen.findByText(/SpecFlow cannot use the record of this change/)).toBeTruthy();
    expect(screen.getByText('journal-corrupt')).toBeTruthy();
    expect(screen.queryByText(/The repository does not show/)).toBeNull();
  });
});
