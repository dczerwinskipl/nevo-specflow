import { gitRead } from '../branch-update';

/** A line of about 200 characters a branch; a repository with more refs than fit is refused. */
const REFS_MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const LOCAL = 'refs/heads/';
const REMOTES = 'refs/remotes/';

export interface LocalBranch {
  readonly name: string;
  readonly head: string;
  /** Committer time of `head`, ISO 8601. */
  readonly committedAt: string;
  readonly subject: string;
  /** The full name of the ref it tracks. */
  readonly upstream?: string;
}

/** All branches of the repository, as one moment had them. */
export interface RepositoryRefs {
  /** The newest commit first. */
  readonly branches: readonly LocalBranch[];
  /** The commit of each `refs/remotes/…`, of every remote. */
  readonly published: ReadonlyMap<string, string>;
}

/**
 * A symbolic ref (`refs/heads/master` that stands for `main`) is not among the branches: it has no
 * commits of its own, and a write to it would move the branch it stands for.
 */
export async function readRepositoryRefs(root: string): Promise<RepositoryRefs> {
  const [local, remote] = await Promise.all([
    listRefs(root, LOCAL, [
      '%(refname)',
      '%(objectname)',
      '%(committerdate:iso-strict)',
      '%(upstream)',
      '%(symref)',
      '%(contents:subject)',
    ]),
    listRefs(root, REMOTES, ['%(refname)', '%(objectname)']),
  ]);

  return {
    branches: local.flatMap(
      ([ref = '', head = '', committedAt = '', upstream = '', symref = '', subject = '']) =>
        symref !== ''
          ? []
          : [
              {
                name: ref.slice(LOCAL.length),
                head,
                committedAt,
                subject,
                ...(upstream !== '' ? { upstream } : {}),
              },
            ],
    ),
    published: new Map(remote.map(([ref = '', head = '']) => [ref, head])),
  };
}

/** `origin/main` of `refs/remotes/origin/main`, `main` of `refs/heads/main`. */
export const shortRef = (ref: string): string => ref.replace(/^refs\/(?:heads|remotes)\//u, '');

/** Whether the ref that `branch` tracks is not there any more. */
export function isUpstreamGone(upstream: string, { branches, published }: RepositoryRefs): boolean {
  return upstream.startsWith(LOCAL)
    ? !branches.some(({ name }) => LOCAL + name === upstream)
    : !published.has(upstream);
}

async function listRefs(
  root: string,
  prefix: string,
  fields: readonly string[],
): Promise<readonly string[][]> {
  const listed = await gitRead(
    root,
    ['for-each-ref', '--sort=-committerdate', `--format=${fields.join('%00')}`, prefix],
    { maxOutputBytes: REFS_MAX_OUTPUT_BYTES, coalesce: true },
  );

  return listed
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\0'));
}
