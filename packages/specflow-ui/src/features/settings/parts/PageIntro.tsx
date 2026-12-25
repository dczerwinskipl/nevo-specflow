import type { ReactNode } from 'react';
import { Typography } from '@nevo/ui';
import { PageNotices } from './PageNotices';

export function PageIntro({
  title,
  icon,
  intro,
  aside,
  notices,
}: {
  title: string;
  icon?: ReactNode;
  intro?: ReactNode;
  /** The page's scope, or the state of the agent. */
  aside?: ReactNode;
  /** What this page alone has to say before its values. */
  notices?: ReactNode;
}) {
  return (
    <header className="grid gap-1 pb-2">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <Typography
          as="h1"
          variant="title-lg"
          tabIndex={-1}
          data-page-title
          className="flex min-w-0 items-center gap-2.5 text-content-primary outline-none [overflow-wrap:anywhere]"
        >
          {icon ? <span className="flex shrink-0 text-content-secondary">{icon}</span> : null}
          <span className="min-w-0">{title}</span>
        </Typography>
        {aside}
      </div>
      {intro ? (
        <p className="m-0 max-w-[44rem] text-body-md text-content-secondary">{intro}</p>
      ) : null}
      <PageNotices>{notices}</PageNotices>
    </header>
  );
}
