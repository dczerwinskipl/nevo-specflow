/**
 * What an update merges, a comparison compares with or a merge commit names: `origin/main` when it
 * was read from the remote, else the local branch (`main`). Always from the value's own
 * `integration`: an open update keeps the source it started with, whichever action opened it.
 */
export function sourceName(source: { readonly branch: string; readonly remote?: string }): string {
  return source.remote === undefined ? source.branch : `${source.remote}/${source.branch}`;
}
