/** A name that is safe as an argument and as a part of a ref; any other remote is not offered. */
const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

/** The remote to use: the one the integration branch tracks, else `origin`, else the only one. */
export function chooseRemote(
  configured: readonly string[],
  tracked: string | undefined,
): string | undefined {
  const names = configured.filter((name) => REMOTE_NAME.test(name));
  if (tracked !== undefined && names.includes(tracked)) {
    return tracked;
  }

  return names.includes('origin') ? 'origin' : names.length === 1 ? names[0] : undefined;
}

/**
 * The fetch URL of each remote in the output of `git remote -v`. A remote without one is left out:
 * a setting such as `remote.origin.prune` in the user's own configuration is enough for Git to list it.
 */
export function remoteUrlsOf(listed: string): ReadonlyMap<string, string> {
  const lines = listed.matchAll(/^([^\t\r\n]+)\t(.+) \(fetch\)/gmu);

  return new Map([...lines].map((line) => [line[1]!, line[2]!]));
}

/** The host of a remote URL (`https://host/…`, `ssh://git@host/…`, `git@host:path`). */
export function hostOfRemoteUrl(url: string): string | undefined {
  if (url.includes('://')) {
    return URL.canParse(url) ? new URL(url).hostname || undefined : undefined;
  }

  // One letter before the colon is a Windows drive; `helper::address` names a remote helper.
  return /^(?:[^@/\\:]+@)?([A-Za-z0-9][A-Za-z0-9.-]+):(?!:)/u.exec(url)?.[1];
}
