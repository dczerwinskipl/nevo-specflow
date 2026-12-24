import type { HTMLAttributes } from 'react';

import { cn } from '../../../lib';

/** The list around `NavigationRow` items. */
export function NavigationList({ className, ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={cn('m-0 grid list-none gap-0.5 p-0', className)} {...props} />;
}
