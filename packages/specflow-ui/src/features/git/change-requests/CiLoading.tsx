import { Skeleton, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';

/** Beside each other from 50rem of the page's own width, in one column under it. */
export const COLUMNS = {
  page: '@container/ci w-full max-w-[80rem] min-w-0',
  pair: 'grid min-w-0 items-start grid-cols-[minmax(0,1fr)] @[50rem]/ci:grid-cols-[42%_minmax(0,1fr)]',
  second: '@[50rem]/ci:pl-10',
} as const;

const ROWS = ['w-1/3', 'w-1/4', 'w-2/5', 'w-1/4', 'w-1/3'];

/** Rows of checks that are being read. */
export const ChecksLoading = () => (
  <div className="grid gap-4 border-t border-divider-section py-4" data-checks-loading="">
    <Skeleton className="h-5 w-44" />
    {ROWS.map((width, index) => (
      <Skeleton key={index} className={cn('h-4', width)} />
    ))}
  </div>
);

/** The page before anything of it is read, in its own shape. */
export function CiLoading() {
  const { t } = useTranslation();

  return (
    <div className={COLUMNS.page} role="status" aria-label={t('common.loading')} data-ci-loading="">
      <div className="grid gap-3 pb-4">
        <Skeleton className="h-6 w-96 max-w-full" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className={COLUMNS.pair}>
        {[undefined, COLUMNS.second].map((className, index) => (
          <div
            key={index}
            className={cn('grid gap-3 border-t border-divider-section py-4', className)}
          >
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-4 w-64 max-w-full" />
            <Skeleton className="h-4 w-48 max-w-full" />
          </div>
        ))}
      </div>
      <ChecksLoading />
    </div>
  );
}
