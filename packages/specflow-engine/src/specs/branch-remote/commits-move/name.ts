import { GitCapabilityError } from '../../../git/errors';
import { createLocalGitClient } from '../../../version-control/git/client';
import { remoteBranchRef } from '../../../version-control/git/refs';
import { gitRead } from '../../branch-update';
import { asciiKebabCase } from '../../model';

/** Why no branch of a name is made. */
export type NameObstacle =
  /** SpecFlow or Git does not accept it. */
  | { readonly reason: 'name-refused' }
  /**
   * There is one already, here or on the remote as of the last fetch, or one Git cannot keep beside it:
   * `fix` and `fix/a`, or the same name in other letter case.
   */
  | { readonly reason: 'name-taken'; readonly where: 'local' | 'remote' };

const HEADS = 'refs/heads/';
const SLUG_MAX = 50;
const TYPES = 'fix|docs|chore|refactor|perf|test|build|ci|style|revert';
/** `feat(ui)!: a page` */
const CONVENTIONAL = new RegExp(`^(feat|${TYPES})(?:\\([^)]*\\))?!?:\\s*(.+)$`, 'u');

export interface BranchNames {
  readonly local: readonly string[];
  readonly remote: readonly string[];
}

export async function readBranchNames(home: string, remote?: string): Promise<BranchNames> {
  const prefix = remote === undefined ? undefined : remoteBranchRef(remote, '');
  const refs = (
    await gitRead(home, ['for-each-ref', '--format=%(refname)', HEADS, ...(prefix ? [prefix] : [])])
  ).split('\n');
  const named = (start: string | undefined) =>
    refs.flatMap((ref) => (start && ref.startsWith(start) ? [ref.slice(start.length)] : []));

  return { local: named(HEADS), remote: named(prefix).filter((name) => name !== 'HEAD') };
}

export async function nameObstacle(
  home: string,
  name: string,
  names: BranchNames,
): Promise<NameObstacle | undefined> {
  try {
    await createLocalGitClient(home).validateBranch(name);
  } catch (error) {
    if (error instanceof GitCapabilityError && error.code === 'GIT_POLICY_INVALID') {
      return { reason: 'name-refused' };
    }

    throw error;
  }

  return takenIn(names, name);
}

function takenIn(names: BranchNames, name: string): NameObstacle | undefined {
  for (const where of ['local', 'remote'] as const) {
    if (names[where].some((other) => isInTheWay(other, name))) {
      return { reason: 'name-taken', where };
    }
  }

  return undefined;
}

/** Not every file system tells letter case apart, and a colleague's may be one of those. */
function isInTheWay(other: string, name: string): boolean {
  const [a, b] = [other.toLowerCase(), name.toLowerCase()];

  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

/** As many words as {@link SLUG_MAX} has place for. */
const wholeWords = (slug: string): string =>
  slug.length <= SLUG_MAX
    ? slug
    : slug
        .slice(0, SLUG_MAX + 1)
        .replace(/-[^-]*$/u, '')
        .slice(0, SLUG_MAX);

/** A free name after the subject of a commit: `docs/fix-the-link-to-the-example`. */
export function proposeName(
  { subject, sha }: { readonly subject: string; readonly sha: string },
  names: BranchNames,
): string | undefined {
  const [, type = 'feat', text = subject] = CONVENTIONAL.exec(subject) ?? [];
  const slug = wholeWords(asciiKebabCase(text, 200)) || 'commits-' + sha.slice(0, 7);
  const name = `${type === 'feat' ? 'feature' : type}/${slug}`;

  return [name, ...Array.from({ length: 8 }, (_, index) => `${name}-${index + 2}`)].find(
    (candidate) => takenIn(names, candidate) === undefined,
  );
}
