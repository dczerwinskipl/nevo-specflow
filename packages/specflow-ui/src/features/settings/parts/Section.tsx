import type { ReactNode } from 'react';
import { Typography } from '@nevo/ui';
import { ScopeLabel, type SettingScope } from './ScopeLabel';

/** A group of settings: its name, whom it applies to when the page mixes scopes, and the rows. */
export function Section({
  title,
  text,
  scope,
  as: Rows = 'dl',
  children,
}: {
  title: string;
  text?: ReactNode;
  scope?: SettingScope;
  /** What the rows are: settings with their values, steps in order, or a table of its own. */
  as?: 'dl' | 'ol' | 'div';
  children?: ReactNode;
}) {
  return (
    <section className="pt-6">
      <div className="flex items-center justify-between gap-4 pb-2">
        <Typography as="h2" variant="section-title" className="text-content-primary">
          {title}
        </Typography>
        {scope ? <ScopeLabel scope={scope} /> : null}
      </div>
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
