import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, cn } from '@nevo/ui';
import { ChevronLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { TreeSearchField } from '../../../../shared/document-tree';
import type { BranchCommit } from '../../branch-update/api';
import type { ListName, Selection } from '../address';
import { isCommitList } from '../model/lists';
import type { PageFile, RepositoryModel } from '../model/model';
import { headingClassName } from '../sections/Section';
import { listCount, listTitle } from './listOf';

/** What the list knows of the choice that the page may not. */
interface Shown {
  readonly query: string;
  readonly commit?: BranchCommit;
}

export interface FullListProps {
  readonly model: RepositoryModel;
  readonly list: ListName;
  /** Of a comparison: which pull request, or which part of the branch. */
  readonly item?: string | undefined;
  /** The files of a comparison; `undefined` while they are read. */
  readonly compared: readonly PageFile[] | undefined;
  /** What the branch changed is still being compared with its target. */
  readonly isComparing?: boolean;
  readonly selected: Selection | undefined;
  /** What was searched for when the list was left; without it the list opens whole. */
  readonly query?: string | undefined;
  readonly onShow: (next: Selection, from: Shown) => void;
  /** Absent on a phone, whose header has the way back and the title, and beside the page. */
  readonly onBack?: (() => void) | undefined;
  /** Between the page and the diff on a very wide screen: a title and nothing to go back from. */
  readonly isBeside?: boolean;
}

/** Around every list in full: the way back, its name and its search, which stay in sight. */
export function ListFrame({
  props: { model, list, item, compared, onBack, isBeside = false },
  query,
  onQuery,
  onKeyDown,
  children,
}: {
  readonly props: FullListProps;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const heading = useRef<HTMLHeadingElement>(null);
  const isInPlace = onBack !== undefined;
  // The row that opened the list left with the sections: the reader goes on from the list's name.
  useEffect(() => {
    if (isInPlace) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [isInPlace]);

  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)]"
      data-full-list={list}
      onKeyDown={onKeyDown}
    >
      <div
        className={cn(
          'sticky top-0 z-10 grid min-w-0 gap-3 bg-workspace-material pb-3',
          isInPlace || isBeside ? '-mt-4 pt-4' : '-mt-3 pt-3',
        )}
      >
        {isInPlace || isBeside ? (
          <div className="grid justify-items-start gap-3">
            {onBack ? (
              <TextAction className="inline-flex items-center gap-1 text-body-sm" onClick={onBack}>
                <Icon name={ChevronLeft} size="sm" />
                {t('git.page.back')}
              </TextAction>
            ) : null}
            <div className="flex min-w-0 items-center gap-2">
              <h2 ref={heading} tabIndex={-1} className={cn(headingClassName, 'outline-none')}>
                {say(listTitle(model, list, item))}
              </h2>
              <span className="text-body-sm text-content-muted">
                {listCount(model, list, compared)}
              </span>
            </div>
          </div>
        ) : null}
        <TreeSearchField
          className="pointer-coarse:[&_input]:min-h-11"
          label={t(isCommitList(list) ? 'git.page.searchCommits' : 'git.page.searchFiles')}
          value={query}
          onChange={onQuery}
          onClear={() => onQuery('')}
        />
      </div>
      {children}
    </div>
  );
}

export const isChosen = (selected: Selection | undefined, to: Selection) =>
  selected?.show === to.show && selected?.item === to.item && selected?.file === to.file;
