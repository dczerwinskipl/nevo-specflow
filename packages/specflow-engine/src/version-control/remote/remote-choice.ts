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

/**
 * Whether a push to `remote` would send commits anywhere but to the one repository Git fetches it
 * from: `git remote -v` lists every push URL, with `pushurl`, a second `url` and `pushInsteadOf`.
 */
export function pushesElsewhere(listed: string, remote: string): boolean {
  const targets = [...listed.matchAll(/^([^\t\r\n]+)\t(.+) \(push\)/gmu)]
    .filter((line) => line[1] === remote)
    .map((line) => line[2]!);
  const source = remoteUrlsOf(listed).get(remote);

  return (
    source === undefined ||
    targets.length !== 1 ||
    (targets[0] !== source && repositoryOf(targets[0]!) !== repositoryOf(source))
  );
}

/** The same repository over HTTPS and SSH. A local path stands for itself. */
function repositoryOf(url: string): string {
  const repository = remoteRepositoryOf(url);

  return repository === undefined ? url : `${repository.host}/${repository.path}`;
}

/** Where a remote URL points, without its user, password and port. */
export interface RemoteRepository {
  /** In lower case; an SSH alias of the user's own configuration stays an alias. */
  readonly host: string;
  /** `owner/name`, or with any number of groups `group/sub/name`; without `.git`. */
  readonly path: string;
}

/** The repository of a remote URL; `undefined` for a local path. */
export function remoteRepositoryOf(url: string): RemoteRepository | undefined {
  const host = hostOfRemoteUrl(url);
  if (host === undefined) {
    return undefined;
  }

  const path = url.includes('://') ? new URL(url).pathname : url.slice(url.indexOf(':') + 1);

  return {
    host: host.toLowerCase(),
    path: path.replace(/^\/+|\/+$/gu, '').replace(/\.git$/u, ''),
  };
}

/** The host of a remote URL (`https://host/…`, `ssh://git@host/…`, `git@host:path`). */
export function hostOfRemoteUrl(url: string): string | undefined {
  if (url.includes('://')) {
    return URL.canParse(url) ? new URL(url).hostname || undefined : undefined;
  }

  // One letter before the colon is a Windows drive; `helper::address` names a remote helper.
  return /^(?:[^@/\\:]+@)?([A-Za-z0-9][A-Za-z0-9.-]+):(?!:)/u.exec(url)?.[1];
}
