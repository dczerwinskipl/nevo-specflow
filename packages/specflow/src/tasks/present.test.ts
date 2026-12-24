import type { ExecutionInspection, ExecutionReading } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { inspectionOutput, listLines } from './present';

const ATTENTION = [
  {
    subject: { kind: 'task', specId: 'spec', taskId: 'ctx' },
    reason: 'context-unresolved',
    actor: 'owner',
    action: 'edit-context',
    message: '1 required context entry does not resolve.',
  },
];

describe('tasks list', () => {
  it('prints the neutral facts of each Task and every attention item, no dashboard group', () => {
    const record = (taskId: string) => ({ taskId, title: `Title ${taskId}`, status: 'ready' });
    const reading = {
      inspection: {
        tasks: [{ record: record('base') }, { record: record('after') }, { record: record('ctx') }],
        brokenTasks: ['gone'],
        attention: ATTENTION,
      },
      facts: new Map([
        ['base', { position: { state: 'not-started' }, startable: true, startBlockers: [] }],
        [
          'after',
          {
            position: { state: 'not-started' },
            startable: false,
            startBlockers: [{ kind: 'dependencies', waitingFor: ['base'], unsatisfiable: [] }],
          },
        ],
        [
          'ctx',
          {
            position: { state: 'not-started' },
            startable: false,
            startBlockers: [{ kind: 'context-unresolved', entries: [] }],
          },
        ],
      ]),
    } as unknown as ExecutionReading;

    expect(listLines(reading)).toEqual([
      'base  ready  not started  can start  Title base',
      'after  ready  not started  cannot start: waits for base  Title after',
      'ctx  ready  not started  cannot start: context-unresolved  Title ctx',
      'gone  broken (restore its files from Git)',
      'Task ctx: Attention (context-unresolved; owner: edit-context): 1 required context entry does not resolve.',
    ]);
  });
});

describe('--json', () => {
  it('prints each run without the workflow definition it carries', () => {
    const run = { workflow: { id: 'flow' }, attempts: [], returns: [] };
    const carrying = { ...run, definition: { id: 'flow', steps: [] } };
    const inspection = {
      specId: 's',
      specification: { record: { archetype: 'feature', run: carrying } },
      tasks: [{ record: { taskId: 'a', run: carrying } }, { record: { taskId: 'b' } }],
    } as unknown as ExecutionInspection;

    expect(inspectionOutput(inspection)).toEqual({
      specId: 's',
      specification: { record: { archetype: 'feature', run } },
      tasks: [{ record: { taskId: 'a', run } }, { record: { taskId: 'b' } }],
    });
  });
});
