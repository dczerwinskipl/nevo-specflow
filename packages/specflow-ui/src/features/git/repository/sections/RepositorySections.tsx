import type { ReactNode } from 'react';
import { Skeleton } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { isUntouched, type RepositoryModel } from '../model/model';
import { shownRows } from '../model/lists';
import { OpenUpdateSection } from '../merge/OpenUpdateSection';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { Branch } from './Branch';
import { BranchHead } from './BranchHead';
import { Details, type RegisteredCheckout } from './Details';
import { Incoming, OnRemote, Uncommitted, Unpushed, type SectionProps } from './FilesAndCommits';
import type { PageNavigation } from './navigation';
import { Pulls } from './Pulls';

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

const longLists = ({ files, unpushed, origin, incoming, willConflict, merge }: RepositoryModel) => [
  files.length,
  unpushed.total,
  origin.total,
  incoming.total,
  willConflict.length,
  merge?.conflicts.length ?? 0,
  merge?.outside.length ?? 0,
];

/** Where the changes are and what waits, from the files on disk to the integration branch. */
export function RepositorySections({
  page,
  navigation,
  registered,
  nothingYet,
}: {
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
  readonly registered: RegisteredCheckout;
  /** On a phone the page itself says that nothing was changed yet; beside it the pane does. */
  readonly nothingYet?: ReactNode;
}) {
  const { model, unread, failure } = page;
  if (unread.has('files') || (unread.has('branch') && !failure)) {
    return <SectionsLoading />;
  }

  const isNew = !failure && page.update.view === undefined && isUntouched(model);
  const part: SectionProps = { page, navigation, shown: shownRows(longLists(model)) };

  return (
    <div className="grid min-w-0" data-repository-page="">
      <div className="pb-4">
        <BranchHead page={page} saysNothingYet={isNew && nothingYet !== undefined} />
      </div>
      <OpenUpdateSection {...part} />
      <Uncommitted {...part} />
      <Unpushed {...part} />
      <OnRemote {...part} />
      <Incoming {...part} />
      <Pulls page={page} navigation={navigation} />
      <Branch page={page} navigation={navigation} />
      {isNew && nothingYet ? (
        <div className="border-t border-divider-section" data-repository-section="empty">
          {nothingYet}
        </div>
      ) : null}
      <Details page={page} registered={registered} />
    </div>
  );
}
