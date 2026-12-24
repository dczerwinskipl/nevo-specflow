import { isReturnRecord, type ReturnRecord } from '@nevo/workflow';

import { EXECUTION_RUN_WORKFLOW_FILE, FINDING_DECISION_SUFFIX } from '../../specs/execution-paths';
import { WorkflowError } from '../errors';
import { isFindingId } from './finding-decision';
import type { WorkflowDefinition } from '../definitions/model';
import type { AttemptRecord, WorkflowRun } from './model';

/**
 * How a run is stored: its current state in one file, each ended attempt or return in a file of its
 * own and the definition it started with in another (`./codec.ts`, `./filesystem-store.ts`). The run value everything above the store works with
 * holds the whole history; this module splits and joins the two. Pure.
 *
 * The coordinator numbers the records of a run 1, 2, 3, ... in the order they are made, so the state
 * proves its history complete with one number: the entries are exactly 1 to `lastEntry`, and an active
 * attempt comes right after them.
 */

/** An ended attempt or a return: one file of the history. */
export type RunEntry = AttemptRecord | ReturnRecord;

/** The state file's part of a run; its size does not depend on the length of the history. */
export type RunState = Omit<WorkflowRun, 'attempts' | 'returns' | 'definition'> & {
  /** The sequence of the last history entry; 0 when the run has none. */
  readonly lastEntry: number;
  /** The attempt in progress, which becomes a history entry when it ends. */
  readonly active?: AttemptRecord;
};

const ENTRY_FILE = /^\d{6,}\.yaml$/u;

/** The file name of an entry: its sequence padded with zeros, so names sort in history order. */
export const runEntryFileName = (sequence: number): string =>
  `${String(sequence).padStart(6, '0')}.yaml`;

/** The sequence an entry's file name stands for, `undefined` when no entry has that name. */
export function sequenceOfEntryFile(name: string): number | undefined {
  const sequence = ENTRY_FILE.test(name) ? Number.parseInt(name, 10) : 0;

  return sequence > 0 && runEntryFileName(sequence) === name ? sequence : undefined;
}

/** The file name of the owner's decision about a finding of the run, beside the run's entries. */
export const findingDecisionFileName = (finding: string): string =>
  `${finding}${FINDING_DECISION_SUFFIX}`;

/** The finding a decision's file name stands for, `undefined` when no decision has that name. */
export function findingOfDecisionFile(name: string): string | undefined {
  const finding = name.endsWith(FINDING_DECISION_SUFFIX)
    ? name.slice(0, -FINDING_DECISION_SUFFIX.length)
    : '';

  return isFindingId(finding) ? finding : undefined;
}

/** Whether `name` is the file of the definition a run started with (`./run-workflow.ts`). */
export const isRunWorkflowFile = (name: string): boolean => name === EXECUTION_RUN_WORKFLOW_FILE;

function corrupt(message: string): never {
  throw new WorkflowError('WORKFLOW_STATE_CORRUPT', message);
}

export function splitRun(run: WorkflowRun): {
  readonly state: RunState;
  readonly entries: readonly RunEntry[];
} {
  const { attempts, returns, definition: _definition, ...rest } = run;
  const isActive = (record: AttemptRecord) =>
    record.endedAt === undefined && record.outcome === undefined;
  const [active, ...others] = attempts.filter(isActive);
  const entries: RunEntry[] = [...attempts.filter((record) => !isActive(record)), ...returns].sort(
    (left, right) => left.sequence - right.sequence,
  );
  const lastEntry = entries.length;
  if (
    others.length > 0 ||
    entries.some((entry, index) => entry.sequence !== index + 1) ||
    (active !== undefined && active.sequence !== lastEntry + 1)
  ) {
    corrupt(
      'The history of a run to store is not numbered without a gap in the order it was made.',
    );
  }

  return { state: { ...rest, lastEntry, ...(active ? { active } : {}) }, entries };
}

/**
 * The run of a state, its entries, which are in sequence order from 1 (`requireEntries`), and the
 * definition stored with it.
 */
export function joinRun(
  state: RunState,
  entries: readonly RunEntry[],
  definition?: WorkflowDefinition,
): WorkflowRun {
  const { lastEntry, active, abandonment, ...rest } = state;
  if (active !== undefined && active.sequence !== lastEntry + 1) {
    corrupt('The active attempt of a stored run does not follow its history.');
  }

  return {
    ...rest,
    attempts: [
      ...entries.filter((entry): entry is AttemptRecord => !isReturnRecord(entry)),
      ...(active ? [active] : []),
    ],
    returns: entries.filter(isReturnRecord),
    ...(abandonment ? { abandonment } : {}),
    ...(definition ? { definition } : {}),
  };
}

/** The history holds exactly the entries 1 to `lastEntry`; `folder` names it in the error. */
export function requireEntries(
  lastEntry: number,
  sequences: ReadonlySet<number>,
  folder: string,
): void {
  for (let sequence = 1; sequence <= lastEntry; sequence += 1) {
    if (!sequences.has(sequence)) {
      corrupt(
        `The run history "${folder}" misses its entry "${runEntryFileName(sequence)}"; restore the state file and its history from Git together.`,
      );
    }
  }

  const extra = [...sequences].find((sequence) => sequence > lastEntry);
  if (extra !== undefined) {
    corrupt(
      `The run history "${folder}" holds "${runEntryFileName(extra)}" after the last entry of the run ("${runEntryFileName(lastEntry)}"). Remove the file if it belongs to another branch's version of the run; otherwise restore the state file and its history from Git together.`,
    );
  }
}
