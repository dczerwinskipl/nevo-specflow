import type { ReactNode } from 'react';
import { Typography } from '@nevo/ui';

/** A group of rows with its name; the only one of a page needs none. */
export function Section({
  title,
  aside,
  text,
  notice,
  as: Rows = 'dl',
  children,
}: {
  title?: string;
  /** What to do with all the rows, beside the name. */
  aside?: ReactNode;
  text?: ReactNode;
  /** What is wrong with the rows, before them or in their place. */
  notice?: ReactNode;
  /** What the rows are: settings with their values, steps in order, or a table of its own. */
  as?: 'dl' | 'ol' | 'div';
  children?: ReactNode;
}) {
  return (
    <section className="pt-6 first-of-type:pt-4 md:pt-10 md:first-of-type:pt-6">
      {title === undefined ? null : (
        <div className="flex items-center justify-between gap-4 pb-2">
          <Typography as="h2" variant="section-title" className="text-content-primary">
            {title}
          </Typography>
          {aside}
        </div>
      )}
      {text ? (
        <p className="m-0 max-w-[44rem] pb-3 text-body-sm text-content-secondary">{text}</p>
      ) : null}
      {notice ? <div className="not-last:pb-4 empty:hidden">{notice}</div> : null}
      {children ? (
        <Rows className="m-0 list-none divide-y divide-divider border-y border-divider p-0">
          {children}
        </Rows>
      ) : null}
    </section>
  );
}
