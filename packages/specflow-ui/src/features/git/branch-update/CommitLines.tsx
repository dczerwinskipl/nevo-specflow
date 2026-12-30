import type { ComponentProps } from 'react';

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
