import { describe, expect, it } from 'vitest';
import type { CloseRefusalBlocker } from '@nevo/specflow-contracts/specs';
import { createSpecFlowI18n } from '../../../../../i18n';
import { closeReasons, type WorkflowAt } from './WorkflowBlockers';

const i18n = createSpecFlowI18n('en');
const blockers: CloseRefusalBlocker[] = [
  { kind: 'specification-run', subjectIds: ['spec'], message: '' },
  { kind: 'unfinished-tasks', subjectIds: ['t-1', 't-2'], message: '' },
];
const tasks = new Map([
  ['t-1', { id: 't-1', title: 'One', state: 'Draft' }],
  ['t-2', { id: 't-2', title: 'Two', state: 'In progress' }],
]);
const namesOf = (of: readonly CloseRefusalBlocker[], at?: WorkflowAt) =>
  closeReasons(i18n.t, of, tasks, at).map(({ name }) => name);

describe('why a Specification cannot close', () => {
  it('waits for the unfinished Tasks only on the wait step', () => {
    expect(namesOf(blockers, { stepTitle: 'Waiting for tasks', waiting: true })).toEqual([
      'The workflow is waiting for 2 tasks',
    ]);
  });

  it('says first that an agent Session works in the worktree Close would remove', () => {
    expect(
      namesOf([
        ...blockers,
        { kind: 'session-turn-running', subjectIds: ['session-1'], message: '' },
      ]),
    ).toEqual([
      'An agent is working in the worktree',
      'The workflow has not ended',
      '2 unfinished tasks',
    ]);
  });

  it('names the step the workflow is still at, and the unfinished Tasks apart', () => {
    expect(namesOf(blockers, { stepTitle: 'Break the solution down', waiting: false })).toEqual([
      'The workflow is at “Break the solution down”',
      '2 unfinished tasks',
    ]);
  });
});
