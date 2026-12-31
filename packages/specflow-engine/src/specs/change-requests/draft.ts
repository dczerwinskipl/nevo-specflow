import type { SpecFlowEngine } from '../../application';
import { engineExecutionStore } from '../../workflow/composition';
import { gitRead, sharedPart, wasHere, type BranchRef, type MergedChange } from '../branch-update';
import { resolveSpecification } from '../discovery';
import {
  readProposedBranch,
  type NewChangeRequest,
  type ProposedBranch,
} from './new-change-request';

/** What a new change request brings and what its title and description can be made from. */
export interface ChangeRequestDraft extends Pick<
  ProposedBranch,
  'branch' | 'head' | 'base' | 'push'
> {
  /** The title of the Specification; absent for a branch by its name. */
  readonly specification?: string;
  /**
   * Of a branch by its name, instead: the subjects of the commits that `base` and the merged change
   * requests do not have, the 20 newest, the oldest of them first. Merges are left out.
   */
  readonly commits?: readonly string[];
  /** The titles of the Tasks finished since the last merged change request, in that order. */
  readonly tasks: readonly string[];
  /** Whether it follows a merged one. */
  readonly next: boolean;
  /** Most of the last titles on `base` begin with a type, `feat(scope): `. */
  readonly typedTitles: boolean;
}

const TITLES_READ = 20;
const SUBJECTS_READ = 20;
const TYPED_TITLE = /^[a-z]+(?:\([^()]+\))?!?: \S/u;

/** As `readNewChangeRequest`, with the draft when it is `available`. */
export async function readChangeRequestDraft(
  engine: SpecFlowEngine,
  ref: BranchRef,
  merged: readonly MergedChange[],
): Promise<ChangeRequestDraft | Exclude<NewChangeRequest, 'available'> | undefined> {
  const found = await readProposedBranch(engine, ref, merged);
  if (typeof found !== 'object') {
    return found;
  }

  const { root, branch, head, base, baseCommit, push } = found;
  const [parts, titles] = await Promise.all([
    mergedParts(root, head, base, merged),
    gitRead(root, [
      'log',
      '--first-parent',
      `--max-count=${String(TITLES_READ)}`,
      '--format=%s',
      baseCommit,
    ]),
  ]);
  const read = titles.split('\n').filter(Boolean);

  return {
    branch,
    head,
    base,
    ...(push !== undefined ? { push } : {}),
    ...(typeof ref === 'string'
      ? await ofSpecification(engine, ref, branch, await newestOf(root, parts))
      : { tasks: [], commits: await ownSubjects(root, head, [baseCommit, ...parts]) }),
    next: parts.length > 0,
    typedTitles: read.filter((title) => TYPED_TITLE.test(title)).length * 2 > read.length,
  };
}

async function ofSpecification(
  engine: SpecFlowEngine,
  specId: string,
  branch: string,
  after: number | undefined,
): Promise<Pick<ChangeRequestDraft, 'specification' | 'tasks'>> {
  const canonical = await resolveSpecification(engine, specId);

  return {
    specification: canonical.status === 'available' ? canonical.specification.title : branch,
    tasks: await tasksFinishedAfter(engine, specId, after),
  };
}

const ownSubjects = async (
  root: string,
  head: string,
  known: readonly string[],
): Promise<readonly string[]> =>
  (
    await gitRead(root, [
      'log',
      '--no-merges',
      `--max-count=${String(SUBJECTS_READ)}`,
      '--format=%s',
      head,
      '--not',
      ...known,
    ])
  )
    .split('\n')
    .filter(Boolean)
    .reverse();

/** The last commit of the branch that each merged change request brought. */
async function mergedParts(
  root: string,
  head: string,
  integration: string,
  merged: readonly MergedChange[],
): Promise<readonly string[]> {
  const parts = await Promise.all(
    merged
      .filter(({ base }) => base === integration)
      .map(async (change) => {
        // A rebase of the branch replaced its commits, but not the time of the last one.
        const last =
          (await sharedPart(root, head, change)) ??
          ((await wasHere(root, change)) ? change.headCommit : undefined);

        return last === undefined ? [] : [last];
      }),
  );

  return parts.flat();
}

/** When the newest of these commits was made. */
async function newestOf(root: string, commits: readonly string[]): Promise<number | undefined> {
  const times = await Promise.all(
    commits.map(async (commit) =>
      Date.parse((await gitRead(root, ['show', '-s', '--format=%cI', commit])).trim()),
    ),
  );

  return times.length === 0 ? undefined : Math.max(...times);
}

/** None when the Tasks cannot be read: they are only a proposal for a text the user edits. */
async function tasksFinishedAfter(
  engine: SpecFlowEngine,
  specId: string,
  after: number | undefined,
): Promise<readonly string[]> {
  const snapshot = await engineExecutionStore(engine, undefined)
    .read(specId)
    .catch(() => undefined);
  const titles = new Map(snapshot?.manifests.map(({ value }) => [value.id, value.title]));

  return (snapshot?.runs ?? [])
    .flatMap(({ value: { taskId, run } }) => {
      const title = titles.get(taskId);
      const endedAt = Date.parse(run.attempts.at(-1)?.endedAt ?? '');
      const isFinished = run.position.state === 'terminal' && run.position.outcome === 'completed';

      return title !== undefined && isFinished && !(after !== undefined && endedAt <= after)
        ? [{ title, endedAt }]
        : [];
    })
    .sort((a, b) => a.endedAt - b.endedAt)
    .map(({ title }) => title);
}
