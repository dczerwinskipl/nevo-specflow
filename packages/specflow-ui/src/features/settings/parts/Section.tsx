import type { ReactNode } from 'react';
import { Typography } from '@nevo/ui';

/** A group of rows with its name; the only one of a page needs none. */
export function Section({
  title,
  text,
  as: Rows = 'dl',
  children,
}: {
  title?: string;
  text?: ReactNode;
  /** What the rows are: settings with their values, steps in order, or a table of its own. */
  as?: 'dl' | 'ol' | 'div';
  children?: ReactNode;
}) {
  return (
    <section className="pt-10 first-of-type:pt-6">
      {title === undefined ? null : (
        <Typography as="h2" variant="section-title" className="pb-2 text-content-primary">
          {title}
        </Typography>
      )}
      {text ? (
        <p className="m-0 max-w-[44rem] pb-3 text-body-sm text-content-secondary">{text}</p>
      ) : null}
      {children ? (
        <Rows className="m-0 list-none divide-y divide-divider border-y border-divider p-0">
          {children}
        </Rows>
      ) : null}
    </section>
  );
}
