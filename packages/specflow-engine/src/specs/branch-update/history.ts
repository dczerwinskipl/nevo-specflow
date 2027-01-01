/**
 * A bounded commit list of a range between a Specification's branch and its integration branch
 * (#264, ADR 0038 D7) or the branch of the same name on the remote (ADR 0044): newest first, `limit`
 * at a time, with a cursor for the next page. Git facts only: the Git author is never merged with the
 * agent recorded in the trailers, and the trailers are read only on commits the Engine committed.
 */
import type { SpecFlowEngine } from '../../application';
import { ENGINE_EMAIL } from '../../version-control/commits/git-adapter';
import { remoteBranchRef } from '../../version-control/git/refs';
import { readProjectRemote } from '../../version-control/remote/branches';
import { resolveIntegrationBranch } from '../integration-branch';
import { SPECIFICATION_ROOT } from '../repository';
import { gitRead, isObjectId, readFixed, resolveCommit } from './git';
import type { MergedChange } from './merged-changes';
import { branchUpdateError, type BranchUpdatePlan } from './model';
import { parseSpecFlowTrailers, type SpecFlowTrailers, type TrailerAgent } from './message';
import {
  attachedBranchOf,
  headOf,
  resolveBranchUpdateTarget,
  type BranchRef,
  type BranchTarget,
} from './target';

export const BRANCH_COMMITS_DEFAULT_LIMIT = 50;
export const BRANCH_COMMITS_MAX_LIMIT = 200;

/** The history of a whole repository, about 300 characters a commit. */
const HISTORY_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** The pathspecs of everything but SpecFlow's records. */
export const OUTSIDE_RECORDS = ['.', `:(exclude)${SPECIFICATION_ROOT}`] as const;

/**
 * - `branch`: `integration..HEAD`, `incoming`: `HEAD..integration`;
 * - `outgoing`: {@link outgoingRevisions}, `origin`: `HEAD..<the branch on the remote>`.
 */
export type BranchCommitRange = 'branch' | 'incoming' | 'outgoing' | 'origin';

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
  /** It changes SpecFlow's records and nothing else, by {@link OUTSIDE_RECORDS}. Never a merge. */
  readonly recordsOnly?: true;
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
  /** Only of `branch` and `incoming`. */
  readonly integration?: {
    readonly branch: string;
    /** The remote the tip was read from; absent: the local branch. */
    readonly remote?: string;
    readonly commit: string;
  };
  readonly head: string;
  /** How many commits the range holds, or how many of them match the search. */
  readonly total: number;
  readonly commits: readonly BranchCommit[];
  /** Pass it back for the next page; absent on the last. */
  readonly nextCursor?: string;
}

interface Cursor {
  readonly offset: number;
  readonly head: string;
  /** The other end of the range; empty without one. */
  readonly tip: string;
  readonly total: number;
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
      typeof value.tip === 'string' &&
      typeof value.total === 'number'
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

interface CommitListing {
  /** Absent: all of them. */
  readonly limit?: number;
  readonly offset?: number;
  /** The Specifications of the checkout: they complete the record of a commit that names none. */
  readonly occupants: readonly string[];
}

/** At most `limit` commits of the `revisions` (as `git log` takes them), newest first. */
export async function listCommits(
  root: string,
  revisions: readonly string[],
  page: CommitListing & { readonly limit: number },
): Promise<readonly BranchCommit[]> {
  return markRecordsOnly(root, await readCommits(root, revisions, page));
}

/** Of a list as long as a page at most: every commit is an argument. An empty commit changes no records. */
async function markRecordsOnly(
  root: string,
  commits: readonly BranchCommit[],
): Promise<readonly BranchCommit[]> {
  const listed = commits.filter(({ merge }) => !merge).map(({ sha }) => sha);
  if (listed.length === 0) {
    return commits;
  }

  const changing = async (shas: readonly string[], paths: readonly string[]) =>
    new Set(
      shas.length === 0
        ? []
        : (
            await gitRead(root, [
              'rev-list',
              '--no-walk',
              '--full-history',
              ...shas,
              '--',
              ...paths,
            ])
          ).split('\n'),
    );
  const others = await changing(listed, OUTSIDE_RECORDS);
  const records = await changing(
    listed.filter((sha) => !others.has(sha)),
    [SPECIFICATION_ROOT],
  );

  return commits.map((commit) =>
    records.has(commit.sha) ? { ...commit, recordsOnly: true } : commit,
  );
}

async function readCommits(
  root: string,
  revisions: readonly string[],
  { limit, offset = 0, occupants }: CommitListing,
): Promise<readonly BranchCommit[]> {
  const out = await gitRead(
    root,
    [
      'log',
      '--no-color',
      ...(limit !== undefined ? [`--max-count=${String(limit)}`] : []),
      `--skip=${String(offset)}`,
      `--format=${['%H', '%h', '%an', '%ae', '%aI', '%P', '%ce', '%s', '%(trailers:only,unfold)'].join('%x1f')}%x1e`,
      ...revisions,
      '--',
    ],
    { maxOutputBytes: HISTORY_MAX_OUTPUT_BYTES },
  );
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
              occupants,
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
 * The commits of `head` that neither a branch of the remote nor a merged change request has, as
 * `git rev-list` takes them: what a push sends that is new. Of `merged` the ones this repository has
 * count.
 */
export async function outgoingRevisions(
  root: string,
  remote: string,
  head: string,
  merged: readonly MergedChange[],
): Promise<readonly string[]> {
  const known = await Promise.all(
    merged.map(async ({ headCommit }) =>
      isObjectId(headCommit) && (await resolveCommit(root, headCommit)) !== undefined
        ? [headCommit]
        : [],
    ),
  );

  return [head, '--not', `--remotes=${remote}`, ...known.flat()];
}

/** What a list is of. Two reads with the same `tip` and as many commits list the same ones. */
interface ListedRange {
  readonly tip: string;
  /** As `git log` takes them; absent: there is nothing to list. */
  readonly revisions?: readonly string[];
  readonly count: () => Promise<number>;
  readonly integration?: BranchCommitPage['integration'];
}

async function integrationRange(
  { root, integration, policy }: BranchTarget,
  head: string,
  range: 'branch' | 'incoming',
): Promise<ListedRange> {
  if ('missing' in integration) {
    throw branchUpdateError('BRANCH_UPDATE_BLOCKED', 'No integration branch is set.', {
      blocker: integration.missing,
    });
  }

  const { branch } = integration;
  const { commit: tip, remote } = await resolveIntegrationBranch(root, integration, policy);
  if (tip === undefined) {
    throw branchUpdateError('BRANCH_UPDATE_BLOCKED', `There is no branch ${branch}.`);
  }

  const [from, to] = range === 'branch' ? [tip, head] : [head, tip];
  const spec = `${from}..${to}`;

  return {
    tip,
    revisions: [spec],
    count: async () =>
      Number((await readFixed(root, ['rev-list', '--count', spec], [from, to], [from])).trim()),
    integration: { branch, ...(remote !== undefined ? { remote } : {}), commit: tip },
  };
}

/** Empty without a remote, and with a detached HEAD: there is nothing to push or pull then. */
async function remoteRange(
  target: BranchTarget,
  head: string,
  range: 'outgoing' | 'origin',
  merged: readonly MergedChange[],
): Promise<ListedRange> {
  const { root, policy } = target;
  const [remote, branch] = await Promise.all([
    readProjectRemote(root, policy.integrationTargetBranch),
    attachedBranchOf(target),
  ]);
  const published =
    remote && branch !== undefined
      ? await resolveCommit(root, remoteBranchRef(remote.name, branch))
      : undefined;
  const tip = published ?? '';
  if (remote === undefined || branch === undefined || (range === 'origin' && tip === '')) {
    return { tip, count: () => Promise.resolve(0) };
  }

  const revisions =
    range === 'origin'
      ? [`${head}..${tip}`]
      : await outgoingRevisions(root, remote.name, head, merged);

  return {
    tip,
    revisions,
    count: async () => Number((await gitRead(root, ['rev-list', '--count', ...revisions])).trim()),
  };
}

function matcherOf(search: string): (commit: BranchCommit) => boolean {
  const text = search.trim().toLowerCase();

  return ({ sha, subject, author, specflow }) =>
    sha.startsWith(text) ||
    [subject, author.name, specflow?.task?.taskId].some((value) =>
      value?.toLowerCase().includes(text),
    );
}

/**
 * The commits of `range`, newest first: `limit` (default 50, at most 200) after the cursor's
 * offset, and with `search` only the ones that match, of the whole range. A cursor from before the
 * range changed is refused (`BRANCH_UPDATE_STALE`): the list starts again. `merged`: as
 * {@link outgoingRevisions}, for `outgoing`.
 */
export async function readBranchCommits(
  engine: SpecFlowEngine,
  input: ({ readonly specId: string } | Exclude<BranchRef, string>) & {
    readonly range: BranchCommitRange;
    readonly search?: string;
    readonly limit?: number;
    readonly cursor?: string;
    readonly merged?: readonly MergedChange[];
  },
): Promise<BranchCommitPage> {
  const limit = input.limit ?? BRANCH_COMMITS_DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > BRANCH_COMMITS_MAX_LIMIT) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'The limit is 1 to 200 commits.');
  }

  const ref: BranchRef = 'specId' in input ? input.specId : { branch: input.branch };
  const target = await resolveBranchUpdateTarget(engine, ref);
  const { root } = target;
  const head = await headOf(target);
  if (head === undefined) {
    throw branchUpdateError('BRANCH_UPDATE_BLOCKED', 'The checkout has no commit.');
  }

  const { range, search } = input;
  const listed =
    range === 'branch' || range === 'incoming'
      ? await integrationRange(target, head, range)
      : await remoteRange(target, head, range, input.merged ?? []);
  const { tip, revisions, integration } = listed;
  const occupants = target.occupants.map((entry) => entry.specId);
  const matching =
    search !== undefined && revisions !== undefined
      ? (await readCommits(root, revisions, { occupants })).filter(matcherOf(search))
      : undefined;
  const total = matching ? matching.length : await listed.count();
  const cursor = input.cursor !== undefined ? decodeCursor(input.cursor) : undefined;
  if (
    cursor !== undefined &&
    (cursor.head !== head || cursor.tip !== tip || cursor.total !== total)
  ) {
    throw branchUpdateError(
      'BRANCH_UPDATE_STALE',
      'The commits of this list changed: list them again.',
    );
  }

  const offset = cursor?.offset ?? 0;
  const commits =
    revisions === undefined
      ? []
      : matching
        ? await markRecordsOnly(root, matching.slice(offset, offset + limit))
        : await listCommits(root, revisions, { limit, offset, occupants });
  const next = offset + commits.length;

  return {
    range,
    ...(integration ? { integration } : {}),
    head,
    total,
    commits,
    ...(next < total ? { nextCursor: encodeCursor({ offset: next, head, tip, total }) } : {}),
  };
}
