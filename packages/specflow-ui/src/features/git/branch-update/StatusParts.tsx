import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { Button, InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';

/** The actions, with the one reason a disabled Continue gives right above them. */
/** The caller may not change the branch (no `spec.update-branch`): actions say so instead. */
export const ReadOnly = createContext(false);

export function Actions({
  children,
  reason,
}: {
  readonly children: ReactNode;
  readonly reason?: string | undefined;
}) {
  const { t } = useTranslation();
  if (useContext(ReadOnly)) {
    return (
      <p className="text-body-sm text-content-secondary" data-branch-update-read-only="">
        {t('git.branchUpdate.noPermission')}
      </p>
    );
  }

  return (
    <div className="grid gap-2" data-branch-update-actions="">
      {reason ? (
        <p className="text-body-sm text-content-secondary" data-branch-update-reason="">
          {reason}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{children}</div>
    </div>
  );
}

/** The leading action: filled while it can run, neutral when disabled (never a faded blue). */
export function Lead({
  enabled,
  children,
  onClick,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <Button variant={enabled ? 'primary' : 'secondary'} disabled={!enabled} onClick={onClick}>
      {children}
    </Button>
  );
}

/** A note with its title line and what it means. */
export function Note({
  tone,
  title,
  children,
}: {
  readonly tone: 'attention' | 'danger' | 'info';
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <InlineNote tone={tone}>
      <span className="grid gap-0.5">
        <span className="font-medium text-content-primary">{title}</span>
        {children ? <span>{children}</span> : null}
      </span>
    </InlineNote>
  );
}

/** Commits behind a disclosure, newest first. `children`: a last line under them. */
export function CommitLines({
  commits,
  children,
  ...props
}: ComponentProps<'ul'> & {
  readonly commits: readonly {
    readonly sha: string;
    readonly shortSha: string;
    readonly subject: string;
  }[];
}) {
  return (
    <ul className="grid gap-0.5 text-body-sm text-content-secondary" {...props}>
      {commits.map((commit) => (
        <li key={commit.sha} className="flex min-w-0 gap-2">
          <span className="shrink-0 font-mono text-content-muted">{commit.shortSha}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{commit.subject}</span>
        </li>
      ))}
      {children}
    </ul>
  );
}
