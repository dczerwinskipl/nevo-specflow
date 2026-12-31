import type { ReactNode } from 'react';
import { Skeleton } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { isUntouched, openPullOf } from '../model/model';
import { BranchHead } from './BranchHead';
import { BranchState, type BranchPart } from './BranchState';
import { History } from './History';
import { PullRequest } from './PullRequest';

const SHAPE = [
  ['w-40', 'w-64', 'w-56'],
  ['w-32', 'w-72', 'w-48'],
] as const;

/** The shape of the sections, until Git answers. */
export function SectionsLoading() {
  const { t } = useTranslation();

  return (
    <div
      className="grid min-w-0"
      data-repository-section="loading"
      role="status"
      aria-label={t('git.page.loading')}
    >
      <div className="grid gap-2 pb-4">
        <Skeleton className="h-5 w-64 max-w-full" />
        <Skeleton className="h-4 w-56 max-w-full" />
      </div>
      {SHAPE.map(([title, ...rows]) => (
        <div key={title} className="grid gap-3 border-t border-divider-section py-4">
          <Skeleton className={`h-5 max-w-full ${title}`} />
          {rows.map((row) => (
            <Skeleton key={row} className={`h-4 max-w-full ${row}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** What is there only for some branches. */
export interface SectionParts {
  /** The Specification whose branch it is. */
  readonly specId?: string | undefined;
  /** What else belongs to the name of the branch. */
  readonly head?: ReactNode;
  /** An update of the branch that runs or is open. */
  readonly update?: ((part: Pick<BranchPart, 'navigation' | 'rows'>) => ReactNode) | undefined;
  /** Where the branch is connected, closed until asked for. */
  readonly details: ReactNode;
}

/** The branch at a glance: what needs somebody first, then what can be opened, then what is looked up. */
export function RepositorySections({
  page,
  navigation,
  rows,
  parts: { specId, head, update, details },
  nothingYet,
  onCloseAutoFocus,
}: BranchPart & {
  readonly parts: SectionParts;
  /** On a phone the page itself says that nothing was changed yet; beside it the pane does. */
  readonly nothingYet?: ReactNode;
  /** Of the dialogs that a section opens itself. */
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { model, unread, failure } = page;
  if (unread.has('files') || (unread.has('branch') && !failure)) {
    return <SectionsLoading />;
  }

  const isNew = !failure && page.update?.view === undefined && isUntouched(model);
  const part: BranchPart = { page, navigation, rows };
  const pull = (
    <PullRequest
      key="pull"
      page={page}
      navigation={navigation}
      specId={specId}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
  const state = (
    <BranchState key="state" {...part} saysNothingYet={isNew && nothingYet !== undefined} />
  );
  // Until they are read, the place of an open one is kept: it would push everything down.
  const isPullFirst = unread.has('pulls') || openPullOf(model) !== undefined;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)]" data-repository-page="">
      <div className="pb-4">
        <BranchHead page={page}>{head}</BranchHead>
      </div>
      {update?.({ navigation, rows })}
      {isPullFirst ? [pull, state] : [state, pull]}
      {isNew && nothingYet ? (
        <div className="border-t border-divider-section" data-repository-section="empty">
          {nothingYet}
        </div>
      ) : null}
      <History {...part} details={details} />
    </div>
  );
}
