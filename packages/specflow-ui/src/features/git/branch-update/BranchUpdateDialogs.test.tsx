// @vitest-environment jsdom
import type { BranchUpdatePreview } from '@nevo/specflow-contracts/specs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { BlockerLines } from './BranchStatus';
import { BranchUpdatePreviewDialog } from './BranchUpdateDialogs';
import { branchUpdateScenarios, previewOf } from './BranchUpdate.stories-support';

afterEach(cleanup);

const CONSEQUENCES: BranchUpdatePreview['consequences'] = [
  { kind: 'documents-pending', count: 2, requiresConfirmation: false },
  { kind: 'secured-work-restore', work: [], requiresConfirmation: true },
  { kind: 'project-home', count: 1, paths: ['.nevo/config.yaml'], requiresConfirmation: true },
] as unknown as BranchUpdatePreview['consequences'];

const actions = {
  onViewChanges: undefined,
  onOpenSession: () => undefined,
  onOpenDocuments: () => undefined,
};

const mergedOf = (
  scenario: 'rewritten' | 'taken-back' | 'taken-back-several' | 'taken-back-rewritten',
) => {
  const status = branchUpdateScenarios[scenario]();

  return status.kind === 'preview' ? status.preview.merged : undefined;
};

/** The icons that say a status: a disclosure's chevron and the close mark are not one. */
function statusIcons(preview: Partial<BranchUpdatePreview>, stale = false) {
  const value = previewOf(preview);
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <BranchUpdatePreviewDialog
        open
        preview={value}
        pending={false}
        stale={stale}
        blockers={<BlockerLines blockers={value.blockers} actions={actions} />}
        onCancel={() => undefined}
        onConfirm={() => undefined}
        onRefresh={() => undefined}
      />
    </LocalizationProvider>,
  );

  return [...screen.getByRole('dialog').querySelectorAll('svg')].filter(
    (icon) => icon.closest('button') === null,
  );
}

describe('one status with an icon in Update branch', () => {
  it('is the merge commit when nothing warns', () => {
    expect(statusIcons({ consequences: [] })).toHaveLength(1);
    expect(screen.getByText(/Creates a merge commit/).closest('[hidden]')).toBeNull();
  });

  it('is said first, then the facts; everything else is behind one Details', () => {
    statusIcons({
      consequences: [
        ...CONSEQUENCES,
        { kind: 'shared-checkout', specIds: ['b'], requiresConfirmation: true },
      ] as unknown as BranchUpdatePreview['consequences'],
    });
    const dialog = screen.getByRole('dialog');
    const at = (text: RegExp) => dialog.textContent.search(text);
    expect(at(/Updates Project Home/)).toBeLessThan(at(/5 new commits in main/));
    expect(at(/5 new commits in main/)).toBeLessThan(at(/Also updates 1 other specification/));

    const behind = [
      /Creates a merge commit/,
      /If files conflict/,
      /saved document changes are committed first/,
    ];
    for (const text of behind) {
      expect(screen.getByText(text).closest('[hidden]')).not.toBeNull();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    for (const text of behind) {
      expect(screen.getByText(text).closest('[hidden]')).toBeNull();
    }
  });

  it('is the first warning; the other consequences are lines', () => {
    expect(statusIcons({ consequences: CONSEQUENCES })).toHaveLength(1);
    expect(screen.getByText(/Updates Project Home/)).toBeTruthy();
    expect(screen.getByText(/saved document changes are committed first/)).toBeTruthy();
  });

  it('is what holds the update, with every reason said', () => {
    const blockers = [
      { kind: 'agent-turn' },
      { kind: 'git-operation-in-progress' },
    ] as unknown as BranchUpdatePreview['blockers'];

    expect(statusIcons({ consequences: CONSEQUENCES, blockers })).toHaveLength(1);
  });

  it('is the work main took back, asked for only when the update can run', () => {
    const merged = mergedOf('taken-back');
    const question = 'main no longer has some of the changes from #82';

    expect(statusIcons({ consequences: CONSEQUENCES, merged })).toHaveLength(1);
    expect(screen.getByText(question)).toBeTruthy();
    expect(screen.getByRole('dialog', { description: new RegExp(question) })).toBeTruthy();
    cleanup();
    expect(statusIcons({ merged }, true)).toHaveLength(1);
    expect(screen.queryByText(question)).toBeNull();
  });

  it('names every pull request whose work is gone, and how many files are not listed', () => {
    const merged = mergedOf('taken-back-several');
    statusIcons({ merged });

    expect(screen.getByText(/some of the changes from #80 and #82/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByText('and 200 more files')).toBeTruthy();
  });

  it.each(['rewritten', 'taken-back-rewritten'] as const)(
    'says which merged files main changed later, without another icon (%s)',
    (scenario) => {
      expect(statusIcons({ merged: mergedOf(scenario) })).toHaveLength(1);
      expect(screen.queryByText('Calendar.tsx')).toBeNull();

      const name = screen.getByText('main later changed 2 files from #82');
      const show = screen
        .getAllByRole('button', { name: 'Show' })
        .find((button) => button.getAttribute('aria-describedby') === name.id);
      fireEvent.click(show!);
      expect(screen.getByText('Calendar.tsx')).toBeTruthy();
    },
  );

  it('is the outdated preview before everything else', () => {
    expect(statusIcons({ consequences: CONSEQUENCES }, true)).toHaveLength(1);
    expect(screen.getByText('The branch changed since this preview.')).toBeTruthy();
  });
});
