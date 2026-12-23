import { ERROR_DETAIL_PATHS_MAX } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../../errors';
import {
  AttributionRefusalError,
  isEngineAttributed,
  type AttributionFacts,
  type DirtyPathFact,
} from '../boundary/attribution';
import type { AgentAttemptJournal, AgentDeclaredPath } from '../journal/model';
import type { InterruptionWork } from './work';

/** Why one path of an interrupted attempt's work cannot be attributed to it now. */
export type InterruptPathCause =
  | 'changed'
  | 'mixed'
  | 'oversize'
  | 'unregistered'
  | 'engine-file-edited'
  | 'project-config-edited'
  | 'nested-repository'
  | 'index-diverged';

const CAUSES: Readonly<Record<InterruptPathCause, string>> = {
  changed: 'changed since the agent stopped',
  mixed: "changed together with someone else's change",
  oversize: 'too large to verify',
  unregistered: 'a file of the Specification without a document type',
  'engine-file-edited': 'a SpecFlow file changed past SpecFlow',
  'project-config-edited': 'a project file that controls agents changed',
  'nested-repository': 'a Git repository inside the checkout',
  'index-diverged': 'partially staged (its staged content is neither HEAD nor the file)',
};

/**
 * Whether Git's status of a path says its index entry is neither the HEAD entry nor the blob of the
 * worktree content now: both sides changed (`MM`, `AM`, `RM`, `AD`, ...). An unknown status counts
 * as diverged (fail closed), as does a path Git listed twice (`D ` and `??`), which the facts leave
 * without a status.
 */
export function isIndexDiverged(fact: Pick<DirtyPathFact, 'status'>): boolean {
  const status = fact.status;
  if (status?.length !== 2) {
    return true;
  }

  const [index, worktree] = [status[0]!, status[1]!];

  return index !== ' ' && index !== '?' && worktree !== ' ';
}

/**
 * The interrupted attempt's work as the checkout has it now (ADR 0036, §3.3): the declared files it
 * commits (`W`, the recorded ones still dirty, each with its recorded hash). Refused
 * `WORKFLOW_INTERRUPT_WORK_CHANGED`, naming each path with its cause, when anything of it cannot be
 * attributed to the attempt:
 *
 * - a ledger entry it shares with another author (`mixed`);
 * - with no Turn settled, any dirty path the Engine does not attribute to itself (the checkout must
 *   still be the clean baseline it started from);
 * - otherwise any such path that is new or different since the last Turn's dirty set (`changed`),
 *   a file too large to verify, an unregistered or hand-edited SpecFlow file, a nested repository;
 * - a declared file whose index entry diverges from both HEAD and its content (`index-diverged`):
 *   the commit takes the worktree bytes, so a different staged state would be lost.
 *
 * Facts that cannot be read in full refuse `WORKFLOW_STATE_CORRUPT` (try again). Pure.
 */
export function verifyInterruptionWork(
  facts: AttributionFacts,
  journal: Pick<AgentAttemptJournal, 'dirtySet'>,
  work: InterruptionWork,
): readonly AgentDeclaredPath[] {
  const recorded = journal.dirtySet;
  if (facts.incomplete || recorded?.truncated === true) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      "SpecFlow cannot read every uncommitted file of the checkout now (too many changed files, or a record of its own writes is unreadable), so it cannot tell the agent's work apart; nothing was written. Try again, or take the attempt over.",
    );
  }

  const causes = new Map<string, InterruptPathCause>();
  const flag = (path: string, cause: InterruptPathCause) => {
    if (!causes.has(path)) {
      causes.set(path, cause);
    }
  };

  work.mixed.forEach((path) => flag(path, 'mixed'));
  const before = new Map((recorded?.paths ?? []).map((entry) => [entry.path, entry]));
  const foreign = facts.paths.filter((fact) => !isEngineAttributed(fact));
  for (const fact of foreign) {
    const was = before.get(fact.path);
    if (fact.area.kind === 'nested-repository') {
      flag(fact.path, 'nested-repository');
    } else if (fact.area.kind === 'specification' && !fact.area.registered) {
      flag(fact.path, 'unregistered');
    } else if (fact.area.kind === 'specification' || fact.area.kind === 'engine') {
      flag(fact.path, 'engine-file-edited');
    } else if (fact.area.kind === 'project-config') {
      flag(fact.path, 'project-config-edited');
    } else if (was?.sha256 !== fact.sha256) {
      flag(fact.path, 'changed');
    } else if (was.oversize === true || fact.oversize === true) {
      flag(fact.path, 'oversize');
    }
  }

  const dirty = new Map(foreign.map((fact) => [fact.path, fact]));
  const declared = work.declared.filter((entry) => dirty.has(entry.path));
  for (const entry of declared) {
    if (entry.oversize === true) {
      flag(entry.path, 'oversize');
    } else if (isIndexDiverged(dirty.get(entry.path)!)) {
      flag(entry.path, 'index-diverged');
    }
  }

  if (causes.size > 0) {
    throw interruptWorkChanged(causes);
  }

  return declared;
}

function interruptWorkChanged(causes: ReadonlyMap<string, InterruptPathCause>): WorkflowError {
  const paths = [...causes.keys()].sort();
  const listed = paths.slice(0, ERROR_DETAIL_PATHS_MAX);
  const more =
    paths.length > listed.length ? `; and ${String(paths.length - listed.length)} more` : '';
  const named = listed.map((path) => `${path} (${CAUSES[causes.get(path)!]})`).join(', ');

  return new AttributionRefusalError(
    'WORKFLOW_INTERRUPT_WORK_CHANGED',
    `SpecFlow cannot attribute these files to the agent's attempt now: ${named}${more}. Nothing was written. Undo those changes and interrupt again, or take the attempt over.`,
    { paths: listed, count: paths.length },
  );
}
