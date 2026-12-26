// @vitest-environment jsdom
import type { BranchUpdatePreview } from '@nevo/specflow-contracts/specs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { BlockerLines } from './BranchStatus';
import { BranchUpdatePreviewDialog } from './BranchUpdateDialogs';
import { previewOf } from './BranchUpdate.stories-support';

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

  it('is the outdated preview before everything else', () => {
    expect(statusIcons({ consequences: CONSEQUENCES }, true)).toHaveLength(1);
    expect(screen.getByText('The branch changed since this preview.')).toBeTruthy();
  });
});
