import { gitRead } from '../branch-update';

/** Most commits read to count from; past it a count says "at least". */
export const COUNTED_COMMITS_MAX = 20_000;
const GRAPH_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export type CommitCount =
  | {
      readonly count: number;
      /** Not every commit was read, so there may be more. */
      readonly partial?: true;
    }
  /** Not every commit was read, and none of this branch: it may have any number, or none. */
  | { readonly unknown: true };

interface GraphCommit {
  readonly parents: readonly string[];
  readonly committedAt: string;
  readonly subject: string;
}

/** The commits that `tips` have and `without` have not. */
export interface CommitGraph {
  readonly commits: ReadonlyMap<string, GraphCommit>;
  readonly partial: boolean;
}

/**
 * Reads the commits with one Git process, however many tips there are. The tips are commits and not
 * names, so a branch that moves meanwhile does not look as if it had nothing of its own.
 */
export async function readCommitGraph(
  root: string,
  tips: readonly string[],
  without: Iterable<string>,
  max = COUNTED_COMMITS_MAX,
): Promise<CommitGraph> {
  const commits = new Map<string, GraphCommit>();
  if (tips.length === 0) {
    return { commits, partial: false };
  }

  const excluded = [...new Set(without)].map((commit) => '^' + commit);
  const listed = await gitRead(
    root,
    [
      'log',
      '--no-color',
      '--no-show-signature',
      `--max-count=${String(max + 1)}`,
      '--format=%H%x00%P%x00%cI%x00%s',
      '--stdin',
    ],
    {
      stdin: [...new Set(tips), ...excluded].join('\n') + '\n',
      maxOutputBytes: GRAPH_MAX_OUTPUT_BYTES,
    },
  );
  const lines = listed.split('\n').filter(Boolean);
  for (const line of lines.slice(0, max)) {
    const [commit = '', parents = '', committedAt = '', subject = ''] = line.split('\0');
    commits.set(commit, { parents: parents.split(' ').filter(Boolean), committedAt, subject });
  }

  return { commits, partial: lines.length > max };
}

/** How many commits of `graph` the history of `tip` holds. */
export function countFrom({ commits, partial }: CommitGraph, tip: string): CommitCount {
  const seen = new Set<string>();
  const next = [tip];
  for (let commit = next.pop(); commit !== undefined; commit = next.pop()) {
    const found = commits.get(commit);
    if (found !== undefined && !seen.has(commit)) {
      seen.add(commit);
      next.push(...found.parents);
    }
  }

  if (partial && seen.size === 0) {
    return { unknown: true };
  }

  return { count: seen.size, ...(partial ? { partial } : {}) };
}
