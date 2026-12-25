import { Skeleton } from '@nevo/ui';

/** One closed row that is still read; the width is about that of a name in it. */
export const SkeletonRow = ({ width }: { width: string }) => (
  <div aria-hidden="true" className="flex h-11 items-center">
    <Skeleton className="h-3.5 max-w-4/5" style={{ width }} />
  </div>
);
