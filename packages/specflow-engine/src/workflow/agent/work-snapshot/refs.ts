import { WorkflowError } from '../../errors';
import type { WorkflowSubject } from '../../state/model';

/**
 * The private refs that hold secured work (#328 S3b): `refs/nevo/<state>/<specId>/<subject>/<attemptId>`,
 * never `git stash` (whose stack every worktree shares). Refs live in the common directory, so every
 * checkout of the repository sees them; the attempt id keeps two checkouts apart.
 *
 * - `set-aside`: work the owner set aside, to resume later (Restore);
 * - `discarded`: work the owner discarded; recoverable (Restore) until it is dropped or the
 *   Specification closes;
 * - `restore-requested`: set-aside or discarded work the owner asked to restore (its manifest keeps
 *   which); the next start of its step restores it.
 *
 * Set-aside and discarded work alike stay until the owner drops them or the Specification closes.
 */
export type WorkRefState = 'set-aside' | 'discarded' | 'restore-requested';

export const WORK_REF_ROOT = 'refs/nevo';
export const WORK_REF_STATES: readonly WorkRefState[] = [
  'set-aside',
  'discarded',
  'restore-requested',
];
const STATES = WORK_REF_STATES;

/** The ref state that holds work secured with `disposition`. */
export const securedRefState = (disposition: 'set-aside' | 'discard'): WorkRefState =>
  disposition === 'discard' ? 'discarded' : 'set-aside';

/** An id as a ref component: the id patterns of Specifications and Tasks, with Git's own limits. */
function component(id: string, what: string): string {
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(id) ||
    id.includes('..') ||
    id.endsWith('.lock') ||
    id.endsWith('.')
  ) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The ${what} "${id}" cannot name a Git ref, so its work cannot be secured; commit it instead.`,
    );
  }

  return id;
}

export interface WorkRefKey {
  readonly specId: string;
  /** `task/<taskId>`, or `specification`. */
  readonly subject: WorkflowSubject;
  readonly attemptId: string;
}

export function workRefName(state: WorkRefState, key: WorkRefKey): string {
  const subject =
    key.subject.kind === 'task'
      ? `task/${component(key.subject.taskId, 'Task id')}`
      : 'specification';

  return `${WORK_REF_ROOT}/${state}/${component(key.specId, 'Specification id')}/${subject}/${component(key.attemptId, 'attempt id')}`;
}

export interface ParsedWorkRef extends WorkRefKey {
  readonly state: WorkRefState;
  readonly ref: string;
}

/** A ref name under `refs/nevo/` as this module writes it; `undefined` for anything else. */
export function parseWorkRef(ref: string): ParsedWorkRef | undefined {
  const parts = ref.split('/');
  if (parts[0] !== 'refs' || parts[1] !== 'nevo') {
    return undefined;
  }

  const state = STATES.find((entry) => entry === parts[2]);
  const specId = parts[3];
  if (state === undefined || specId === undefined) {
    return undefined;
  }

  if (parts.length === 7 && parts[4] === 'task') {
    return {
      state,
      ref,
      specId,
      subject: { kind: 'task', specId, taskId: parts[5]! },
      attemptId: parts[6]!,
    };
  }

  if (parts.length === 6 && parts[4] === 'specification') {
    return { state, ref, specId, subject: { kind: 'specification', specId }, attemptId: parts[5]! };
  }

  return undefined;
}
