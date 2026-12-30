/**
 * What an update merges, a comparison compares with or a merge commit names: `origin/main` when it
 * was read from the remote, else the local branch (`main`). Always from the value's own
 * `integration`: an open update keeps the source it started with, whichever action opened it.
 */
export function sourceName(source: { readonly branch: string; readonly remote?: string }): string {
  return source.remote === undefined ? source.branch : `${source.remote}/${source.branch}`;
}

/**
 * The same in a sentence of the page, which says "main" for the integration branch wherever it was
 * read from. The branch of the same name on the remote keeps its whole name: it is another one.
 */
export function targetName(
  source: Parameters<typeof sourceName>[0] & { readonly source?: string },
): string {
  return source.source === 'upstream' ? sourceName(source) : source.branch;
}
