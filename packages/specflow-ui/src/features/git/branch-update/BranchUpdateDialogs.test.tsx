// @vitest-environment jsdom
import type { BranchUpdatePreview } from '@nevo/specflow-contracts/specs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { BlockerLines } from './BlockerLines';
import { BranchUpdatePreviewDialog } from './BranchUpdateDialogs';
import { UPSTREAM, branchUpdateScenarios, previewOf } from './BranchUpdate.stories-support';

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
  scenario:
    'rewritten' | 'taken-back' | 'taken-back-long' | 'taken-back-several' | 'taken-back-rewritten',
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
        readAt={1}
        pending={false}
        stale={stale}
        blockers={<BlockerLines held={value} integration="main" actions={actions} />}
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
    const show = screen.getByRole('button', { name: 'Show' });
    const title = screen.getByText(/some of the changes from #80 and #82/);
    expect(show.getAttribute('aria-describedby')).toBe(title.id);
    fireEvent.click(show);
    expect(screen.getByText('203 files')).toBeTruthy();
    expect(screen.getByText('and 200 more files')).toBeTruthy();
  });

  it.each([
    ['taken-back', undefined],
    ['taken-back-long', '260 files'],
  ] as const)(
    'says how many files there are only above a list that is cut: %s',
    (scenario, total) => {
      statusIcons({ merged: mergedOf(scenario) });
      fireEvent.click(screen.getByRole('button', { name: 'Show' }));

      const list = screen.queryByRole('region', { name: 'Changes from #82' });
      expect(list !== null).toBe(total !== undefined);
      expect(screen.queryByText(/^\d+ files$/)?.textContent).toBe(total);
      expect(list?.textContent.includes('260 files')).not.toBe(true);
    },
  );

  it.each(['rewritten', 'taken-back-rewritten'] as const)(
    'says of which merged files main has a newer version, without another icon (%s)',
    (scenario) => {
      expect(statusIcons({ merged: mergedOf(scenario) })).toHaveLength(1);
      expect(screen.queryByText('Calendar.tsx')).toBeNull();

      const name = screen.getByText('main has a newer version of 2 files from #82');
      const show = screen
        .getAllByRole('button', { name: 'Show' })
        .find((button) => button.getAttribute('aria-describedby') === name.id);
      fireEvent.click(show!);
      expect(screen.getByText('Calendar.tsx')).toBeTruthy();
    },
  );

  it.each(['taken-back', 'taken-back-rewritten', 'rewritten'] as const)(
    'says beside the merged work what could not be checked, without another icon (%s)',
    (scenario) => {
      expect(statusIcons({ merged: mergedOf(scenario), mergedUnknown: true })).toHaveLength(1);
      expect(
        screen.getAllByText(
          'It could not be checked which changes of this branch are already in main.',
        ),
      ).toHaveLength(1);
    },
  );

  it.each([true, undefined] as const)(
    'says of Pull and merge that removed changes can come back only when they can (%s)',
    (replacedHere) => {
      const plain = statusIcons({ integration: UPSTREAM, consequences: [] });
      cleanup();
      const icons = statusIcons({
        integration: UPSTREAM,
        consequences: [],
        ...(replacedHere ? { replacedHere } : {}),
      });
      expect(icons).toHaveLength(plain.length);
      expect(
        screen.queryAllByText('Changes removed from this branch earlier can come back.'),
      ).toHaveLength(replacedHere ? 1 : 0);
    },
  );

  it('is the outdated preview before everything else', () => {
    expect(statusIcons({ consequences: CONSEQUENCES }, true)).toHaveLength(1);
    expect(screen.getByText('The branch changed since this preview.')).toBeTruthy();
  });
});

describe('the choice for work main took back', () => {
  const merged = mergedOf('taken-back');
  const other = { ...merged!, takenBack: { ...merged!.takenBack!, count: 4 } };
  const radio = (name: 'Keep them on the branch' | 'Remove them from the branch too') =>
    screen.getByRole<HTMLButtonElement>('radio', { name });
  const removes = () =>
    radio('Remove them from the branch too').getAttribute('aria-checked') === 'true';
  const confirm = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  const STALE = 'The branch changed since this preview.';

  /** The dialog under which the preview can be read again. */
  function openDialog() {
    const onRefresh = vi.fn();
    const i18n = createSpecFlowI18n('en');
    const dialog = (
      preview: Partial<BranchUpdatePreview>,
      props: Partial<ComponentProps<typeof BranchUpdatePreviewDialog>> = {},
    ) => (
      <LocalizationProvider instance={i18n}>
        <BranchUpdatePreviewDialog
          open
          preview={previewOf(preview)}
          readAt={1}
          pending={false}
          stale={false}
          blockers={null}
          onCancel={() => undefined}
          onConfirm={() => undefined}
          onRefresh={onRefresh}
          {...props}
        />
      </LocalizationProvider>
    );
    const { rerender } = render(dialog({ merged }));

    return {
      onRefresh,
      show: (...next: Parameters<typeof dialog>) => rerender(dialog(...next)),
    };
  }

  const NEXT = 'f'.repeat(64);
  const LAST = 'e'.repeat(64);

  it('waits while the branch is fetched', () => {
    const { show } = openDialog();
    show({ merged }, { refreshing: 'Fetching from origin…' });

    expect(radio('Keep them on the branch').disabled).toBe(true);
    expect(radio('Remove them from the branch too').disabled).toBe(true);
  });

  it('stays when a new preview asks the same, and the button says it', () => {
    const { show } = openDialog();
    expect(confirm('Update branch').disabled).toBe(false);
    fireEvent.click(radio('Remove them from the branch too'));
    expect(confirm('Update and remove').disabled).toBe(false);

    show({ merged: structuredClone(merged), fingerprint: NEXT });
    expect(removes()).toBe(true);
    expect(confirm('Update and remove').disabled).toBe(false);
  });

  it.each([
    ['asks about other work', other],
    ['asks nothing', { references: ['#82'] }],
  ])('makes the dialog out of date when a new preview %s', (_case, next) => {
    const { show, onRefresh } = openDialog();
    fireEvent.click(radio('Remove them from the branch too'));

    show({ merged: next, fingerprint: NEXT });
    expect(screen.getByText(STALE)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(confirm('Update branch').disabled).toBe(true);

    fireEvent.click(confirm('Refresh'));
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(screen.queryByText(STALE)).toBeNull();
    expect(confirm('Update branch').disabled).toBe(false);
  });

  it('is asked again, once, after a refused update and Refresh', () => {
    const { show } = openDialog();
    fireEvent.click(radio('Remove them from the branch too'));
    show({ merged }, { stale: true });
    fireEvent.click(confirm('Refresh'));

    // Read again: the same question keeps its answer, another one starts from "keep".
    show({ merged, fingerprint: NEXT }, { readAt: 2 });
    expect(removes()).toBe(true);
    show({ merged, fingerprint: NEXT }, { readAt: 2, stale: true });
    fireEvent.click(confirm('Refresh'));
    show({ merged: other, fingerprint: LAST }, { readAt: 3 });
    expect(screen.queryByText(STALE)).toBeNull();
    expect(removes()).toBe(false);
  });

  it('ends the reading that was asked for when it brings the same preview', () => {
    const { show } = openDialog();
    fireEvent.click(radio('Remove them from the branch too'));
    show({ merged }, { stale: true });
    fireEvent.click(confirm('Refresh'));
    show({ merged }, { readAt: 2 });
    expect(removes()).toBe(true);

    // Nobody asked for this one, so its other question is not answered silently.
    show({ merged: other, fingerprint: NEXT }, { readAt: 3 });
    expect(screen.getByText(STALE)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('says of merged work that nobody could check, without an icon', () => {
    expect(statusIcons({ consequences: [], mergedUnknown: true })).toHaveLength(1);
    expect(screen.getByText(/could not be checked|not known/i)).toBeTruthy();
    expect(confirm('Update branch').disabled).toBe(false);
  });

  it('starts from "keep" each time the dialog opens', () => {
    const { show } = openDialog();
    fireEvent.click(radio('Remove them from the branch too'));
    show({ merged }, { open: false });
    show({ merged });

    expect(removes()).toBe(false);
  });
});

describe('what holds the update, line by line', () => {
  const blocker = {
    summary: 'Engine summary.',
    reason: 'Engine reason.',
    remedy: 'Engine remedy.',
  };
  const lines = (blockers: BranchUpdatePreview['blockers']) =>
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <BlockerLines held={{ blockers }} integration="origin/main" actions={actions} />
      </LocalizationProvider>,
    );

  it('keeps the files of the records closed until they are asked for', () => {
    lines([
      { ...blocker, kind: 'spec-records-changed', paths: ['specs/nevo-6-calendar/state.json'] },
    ]);
    expect(screen.getByText(/origin\/main/)).toBeTruthy();
    const files = screen.getByRole('button', { name: 'Show files' });
    expect(files.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(files);
    expect(files.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('state.json')).toBeTruthy();
  });

  it('leaves the words of the Engine to a reason it does not know', () => {
    lines([
      { ...blocker, kind: 'made-later' as 'branch-detached' },
      { ...blocker, kind: 'branch-detached' },
    ]);
    expect(screen.getAllByText(/Engine/)).toHaveLength(1);
    expect(screen.getByText('Engine summary. Engine remedy.')).toBeTruthy();
  });
});
