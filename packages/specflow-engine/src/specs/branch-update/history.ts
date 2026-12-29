/**
 * A bounded commit list of a range between a Specification's branch and its integration branch
 * (#264, ADR 0038 D7): `branch` is `integration..HEAD` ("Commits on this branch"),
 * `incoming` is `HEAD..integration` ("View incoming commits"). Newest first, `limit` at a time, with
 * a cursor for "Show more". Git facts only: the Git author is never merged with the agent recorded
 * in the trailers, and the trailers are read only on commits the Engine committed.
 */
import type { SpecFlowEngine } from '../../application';
import { ENGINE_EMAIL } from '../../version-control/commits/git-adapter';
import { resolveIntegrationBranch } from '../integration-branch';
import { gitRead, readFixed, resolveCommit } from './git';
import { branchUpdateError, type BranchUpdatePlan } from './model';
import { parseSpecFlowTrailers, type SpecFlowTrailers, type TrailerAgent } from './message';
import { resolveBranchUpdateTarget } from './target';

export const BRANCH_COMMITS_DEFAULT_LIMIT = 50;
export const BRANCH_COMMITS_MAX_LIMIT = 200;

export type BranchCommitRange = 'branch' | 'incoming';

/** One commit of the list. */
export interface BranchCommit {
  readonly sha: string;
  readonly shortSha: string;
  readonly subject: string;
  /** The Git author (who the commit names), never the agent. */
  readonly author: { readonly name: string; readonly email: string };
  /** Author time, ISO 8601. */
  readonly authoredAt: string;
  readonly parents: readonly string[];
  readonly merge: boolean;
  /** The SpecFlow record of a commit the Engine committed; absent for any other commit. */
  readonly specflow?: BranchCommitRecord;
}

/** What the trailers of an Engine commit record. */
export interface BranchCommitRecord {
  /** `Nevo-Kind`: `specification-create`, `manual-commit`, `branch-update`, ... */
  readonly kind?: string;
  /** `Nevo-Action`: `attempt-commit`, `branch-update`, ... */
  readonly action?: string;
  readonly attempt?: SpecFlowTrailers['attempt'];
  /** The Task, with its Specification when the commit or the checkout names it (a link target). */
  readonly task?: { readonly taskId: string; readonly specId?: string };
  /** The agent of an attempt commit. */
  readonly agent?: TrailerAgent;
  /** A branch update merge: every resolver Session with its agents. */
  readonly resolvers: SpecFlowTrailers['resolvers'];
  /** A branch update merge: the integration branch and commit it merged. */
  readonly integration?: SpecFlowTrailers['integration'];
  readonly conflicts?: number;
}

export interface BranchCommitPage {
  readonly range: BranchCommitRange;
  readonly integration: {
    readonly branch: string;
    /** The remote the tip was read from; absent: the local branch. */
    readonly remote?: string;
    readonly commit: string;
  };
  readonly head: string;
  /** How many commits the range holds. */
  readonly total: number;
  readonly commits: readonly BranchCommit[];
  /** Pass it back for the next page; absent on the last. */
  readonly nextCursor?: string;
}

interface Cursor {
  readonly offset: number;
  readonly head: string;
  readonly tip: string;
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(text: string): Cursor {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Cursor;
    if (
      Number.isSafeInteger(value.offset) &&
      value.offset >= 0 &&
      typeof value.head === 'string' &&
      typeof value.tip === 'string'
    ) {
      return value;
    }
  } catch {
    // Refused below.
  }

  throw branchUpdateError('BRANCH_UPDATE_INVALID', 'The cursor is not valid.');
}

const FIELD = '\x1f';
const RECORD = '\x1e';

/** The Engine record of a commit, from its trailer lines. */
export function recordOf(
  lines: readonly string[],
  occupants: readonly string[],
): BranchCommitRecord {
  const trailers = parseSpecFlowTrailers(lines);
  // A Task link needs its Specification: the commit's own `Nevo-Spec`, else the checkout's only one.
  const specId =
    trailers.specIds.length === 1
      ? trailers.specIds[0]
      : occupants.length === 1
        ? occupants[0]
        : undefined;

  return {
    ...(trailers.kind !== undefined ? { kind: trailers.kind } : {}),
    ...(trailers.action !== undefined ? { action: trailers.action } : {}),
    ...(trailers.attempt !== undefined ? { attempt: trailers.attempt } : {}),
    ...(trailers.taskId !== undefined
      ? { task: { taskId: trailers.taskId, ...(specId !== undefined ? { specId } : {}) } }
      : {}),
    ...(trailers.agent !== undefined ? { agent: trailers.agent } : {}),
    resolvers: trailers.resolvers,
    ...(trailers.integration !== undefined ? { integration: trailers.integration } : {}),
    ...(trailers.conflicts !== undefined ? { conflicts: trailers.conflicts } : {}),
  };
}

/** At most `limit` commits of the `revisions` (as `git log` takes them), newest first. */
export async function listCommits(
  root: string,
  revisions: readonly string[],
  page: {
    readonly limit: number;
    readonly offset?: number;
    /** The Specifications of the checkout: they complete the record of a commit that names none. */
    readonly occupants: readonly string[];
  },
): Promise<readonly BranchCommit[]> {
  const out = await gitRead(root, [
    'log',
    '--no-color',
    `--max-count=${String(page.limit)}`,
    `--skip=${String(page.offset ?? 0)}`,
    `--format=${['%H', '%h', '%an', '%ae', '%aI', '%P', '%ce', '%s', '%(trailers:only,unfold)'].join('%x1f')}%x1e`,
    ...revisions,
  ]);
  const commits: BranchCommit[] = [];
  for (const record of out.split(RECORD)) {
    const fields = record.replace(/^\n+/u, '').split(FIELD);
    if (fields.length < 9 || fields[0] === '') {
      continue;
    }

    const [sha, shortSha, name, email, authoredAt, parents, committer, subject, trailers] =
      fields as [string, string, string, string, string, string, string, string, string];
    const parentList = parents.split(' ').filter(Boolean);
    commits.push({
      sha,
      shortSha,
      subject,
      author: { name, email },
      authoredAt,
      parents: parentList,
      merge: parentList.length > 1,
      ...(committer === ENGINE_EMAIL
        ? {
            specflow: recordOf(
              trailers.split('\n').filter((line) => line.trim() !== ''),
              page.occupants,
            ),
          }
        : {}),
    });
  }

  return commits;
}

/**
 * The commits an update brings in (`H..T` as it pinned them), newest first, and how many there are:
 * what moved since does not change them.
 */
export async function readUpdateCommits(
  engine: SpecFlowEngine,
  input: Pick<BranchUpdatePlan, 'specId' | 'head' | 'integration'> & { readonly limit: number },
): Promise<{ readonly commits: readonly BranchCommit[]; readonly total: number }> {
  const { root, occupants } = await resolveBranchUpdateTarget(engine, input.specId);
  const range = `${input.head}..${input.integration.commit}`;
  const [count, commits] = await Promise.all([
    gitRead(root, ['rev-list', '--count', range]),
    listCommits(root, [range], {
      limit: input.limit,
      occupants: occupants.map((entry) => entry.specId),
    }),
  ]);

  return { commits, total: Number(count.trim()) };
}

/**
 * The commits of `range`, newest first: `limit` (default 50, at most 200) after the cursor's
 * offset. A cursor from before HEAD or the integration tip moved is refused (`BRANCH_UPDATE_STALE`):
 * the list starts again.
 */
export async function readBranchCommits(
  engine: SpecFlowEngine,
  input: {
    readonly specId: string;
    readonly range: BranchCommitRange;
    readonly limit?: number;
    readonly cursor?: string;
  },
): Promise<BranchCommitPage> {
  const limit = input.limit ?? BRANCH_COMMITS_DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > BRANCH_COMMITS_MAX_LIMIT) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'The limit is 1 to 200 commits.');
  }

  const target = await resolveBranchUpdateTarget(engine, input.specId);
  if ('missing' in target.integration) {
    throw branchUpdateError('BRANCH_UPDATE_BLOCKED', 'No integration branch is set.', {
      blocker: target.integration.missing,
    });
  }

  const { root } = target;
  const head = await resolveCommit(root, 'HEAD');
  const { commit: tip, remote } = await resolveIntegrationBranch(
    root,
    target.integration,
    target.policy,
  );
  if (head === undefined || tip === undefined) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      `There is no branch ${target.integration.branch}, or the checkout has no commit.`,
    );
  }

  const cursor = input.cursor !== undefined ? decodeCursor(input.cursor) : undefined;
  if (cursor !== undefined && (cursor.head !== head || cursor.tip !== tip)) {
    throw branchUpdateError(
      'BRANCH_UPDATE_STALE',
      'The branch or its integration branch moved: list the commits again.',
    );
  }

  const offset = cursor?.offset ?? 0;
  const [from, to] = input.range === 'branch' ? [tip, head] : [head, tip];
  const spec = `${from}..${to}`;
  const total = Number(
    (await readFixed(root, ['rev-list', '--count', spec], [from, to], [from])).trim(),
  );
  const commits = await listCommits(root, [spec], {
    limit,
    offset,
    occupants: target.occupants.map((entry) => entry.specId),
  });
  const next = offset + commits.length;

  return {
    range: input.range,
    integration: {
      branch: target.integration.branch,
      ...(remote !== undefined ? { remote } : {}),
      commit: tip,
    },
    head,
    total,
    commits,
    ...(next < total ? { nextCursor: encodeCursor({ offset: next, head, tip }) } : {}),
  };
}
