import type { SpecFlowEngine } from '../../application';
import { engineExecutionStore } from '../../workflow/composition';
import { gitRead, sharedPart, wasHere, type MergedChange } from '../branch-update';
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
  /** The title of the Specification. */
  readonly specification: string;
  /** The titles of the Tasks finished since the last merged change request, in that order. */
  readonly tasks: readonly string[];
  /** Whether it follows a merged one. */
  readonly next: boolean;
  /** Most of the last titles on `base` begin with a type, `feat(scope): `. */
  readonly typedTitles: boolean;
}

const TITLES_READ = 20;
const TYPED_TITLE = /^[a-z]+(?:\([^()]+\))?!?: \S/u;

/** As `readNewChangeRequest`, with the draft when it is `available`. */
export async function readChangeRequestDraft(
  engine: SpecFlowEngine,
  specId: string,
  merged: readonly MergedChange[],
): Promise<ChangeRequestDraft | Exclude<NewChangeRequest, 'available'> | undefined> {
  const found = await readProposedBranch(engine, specId, merged);
  if (typeof found !== 'object') {
    return found;
  }

  const { root, branch, head, base, baseCommit, push } = found;
  const [canonical, last, titles] = await Promise.all([
    resolveSpecification(engine, specId),
    lastMergedAt(root, head, base, merged),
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
    specification: canonical.status === 'available' ? canonical.specification.title : branch,
    tasks: await tasksFinishedAfter(engine, specId, last),
    next: last !== undefined,
    typedTitles: read.filter((title) => TYPED_TITLE.test(title)).length * 2 > read.length,
  };
}

/** When the newest commit of the branch that a merged change request brought was made. */
async function lastMergedAt(
  root: string,
  head: string,
  integration: string,
  merged: readonly MergedChange[],
): Promise<number | undefined> {
  const times = await Promise.all(
    merged
      .filter(({ base }) => base === integration)
      .map(async (change) => {
        // A rebase of the branch replaced its commits, but not the time of the last one.
        const last =
          (await sharedPart(root, head, change)) ??
          ((await wasHere(root, change)) ? change.headCommit : undefined);

        return last === undefined
          ? []
          : [Date.parse((await gitRead(root, ['show', '-s', '--format=%cI', last])).trim())];
      }),
  );

  return times.flat().length === 0 ? undefined : Math.max(...times.flat());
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
