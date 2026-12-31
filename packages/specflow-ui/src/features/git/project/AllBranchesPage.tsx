import { cn } from '@nevo/ui';
import { useDeferredValue, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TreeSearchField } from '../../../shared/document-tree';
import { useRowKeys } from '../../../shared/windowed-list';
import { useScrolledUnder } from '../changes/toolbar/toolbarFrame';
import { Note } from '../repository/sections/Section';
import { BranchRows, useBranchLines } from './sections/BranchRows';
import { BranchNotes, HostSilence, OldGit } from './sections/Notes';
import { useBranchSummary } from './sections/useBranchEntries';
import type { ShownRepository } from './useProjectRepository';
import { useKeptSearch } from './visits';

/** Every local branch, the newest commit first, found by its name in the browser. */
export function AllBranchesPage({ page }: { readonly page: ShownRepository }) {
  const { t } = useTranslation();
  const [query, setQuery] = useKeptSearch();
  // A keystroke updates the field at once; the list follows when React has time.
  const asked = useDeferredValue(query).trim().toLowerCase();
  const { entries, summary } = useBranchSummary(page);
  const found = useMemo(
    () => entries.filter(({ branch }) => branch.name.toLowerCase().includes(asked)),
    [entries, asked],
  );
  const { remote, branches } = page.repository;
  const lines = useBranchLines(found, remote?.name ?? '');
  const { focus, onKeyDown } = useRowKeys(lines.rows, found);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [list, setList] = useState<HTMLElement | null>(null);
  const isScrolledUnder = useScrolledUnder(bar, list);

  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)]"
      onKeyDown={onKeyDown}
      data-repository-page=""
      data-project-branches=""
    >
      <div
        ref={setBar}
        tabIndex={-1}
        data-branch-line=""
        className={cn(
          'sticky top-0 z-10 outline-none -mx-2 -mt-4 px-2 pt-4 pb-3 md:-mt-6 md:pt-6',
          // Part of the surface until rows scroll under it.
          isScrolledUnder && 'workspace-docked-bar',
        )}
      >
        <TreeSearchField
          className="max-w-96 pointer-coarse:[&_input]:min-h-11"
          label={t('git.project.branches.search')}
          value={query}
          onChange={setQuery}
          onClear={() => setQuery('')}
        />
      </div>
      <div ref={setList} className="min-w-0">
        <div className="grid min-w-0 gap-2 pb-2 empty:hidden">
          <OldGit {...page} />
          {remote ? <HostSilence {...page} /> : null}
          <BranchNotes page={page} summary={summary} />
          {branches.total > branches.entries.length ? (
            <Note>
              {t('git.project.branches.cut', {
                shown: branches.entries.length,
                total: branches.total,
              })}
            </Note>
          ) : null}
        </div>
        {found.length === 0 ? (
          <Note>{t(asked ? 'git.page.noMatch' : 'git.project.branches.none')}</Note>
        ) : (
          <BranchRows branches={lines} label={t('git.project.branches.title')} focus={focus} />
        )}
      </div>
    </div>
  );
}
