import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Skeleton, Spinner } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import { useStartAt } from '../../../../shared/windowed-list';
import type { BranchCommit } from '../../branch-update/api';
import type { CommitList as Read } from '../reads/commitLists';
import { CommitRow, type RowEntry } from '../sections/Row';
import { Note } from '../sections/Section';
import { useListScroller } from './useListScroller';

/** Far enough below what is seen that the next commits are there when the reader arrives. */
const AHEAD = '600px 0px';

/** The end of what was read: it reads on when it comes near, and a keyboard can ask for it. */
function ReadOn({
  isReading,
  onReach,
}: {
  readonly isReading: boolean;
  readonly onReach: () => void;
}) {
  const { t } = useTranslation();
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const reach = useEffectEvent(onReach);
  useEffect(() => {
    if (!end || isReading || typeof IntersectionObserver !== 'function') {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          reach();
        }
      },
      { rootMargin: AHEAD },
    );
    observer.observe(end);

    return () => observer.disconnect();
  }, [end, isReading]);

  return (
    <div
      ref={setEnd}
      className="flex min-h-7 items-center text-body-sm pointer-coarse:min-h-11 pointer-coarse:text-body-md"
    >
      {isReading ? (
        <span role="status" aria-label={t('git.page.loading')}>
          <Spinner size="sm" />
        </span>
      ) : (
        <TextAction onClick={onReach}>{t('git.page.more')}</TextAction>
      )}
    </div>
  );
}

export function CommitList({
  list: { commits, isFailed, hasMore, isReadingMore, readMore, readAgain },
  entryOf,
}: {
  readonly list: Read;
  readonly entryOf: (commit: BranchCommit) => RowEntry;
}) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  // Among the commits that are read; one further down is marked when the reader comes to it.
  useStartAt(
    useListScroller(),
    () => commits && (list.current?.querySelector('[aria-current="true"]') ?? null),
  );
  if (isFailed && !commits) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 text-body-sm" role="alert">
        <Note>{t('git.page.listFailed')}</Note>
        <TextAction onClick={readAgain}>{t('common.retry')}</TextAction>
      </div>
    );
  }

  if (!commits) {
    return (
      <div className="grid gap-3 py-1" role="status" aria-label={t('git.page.loading')}>
        {['w-64', 'w-56', 'w-72', 'w-48'].map((width) => (
          <Skeleton key={width} className={`h-8 max-w-full ${width}`} />
        ))}
      </div>
    );
  }

  return commits.length === 0 ? (
    <Note>{t('git.page.noMatch')}</Note>
  ) : (
    <>
      <ul ref={list}>
        {commits.map((commit) => (
          <li key={commit.sha}>
            <CommitRow commit={commit} {...entryOf(commit)} />
          </li>
        ))}
      </ul>
      {hasMore ? <ReadOn isReading={isReadingMore} onReach={readMore} /> : null}
    </>
  );
}
