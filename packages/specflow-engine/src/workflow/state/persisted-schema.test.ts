import { describe, expect, it } from 'vitest';

import {
  parseRunEntry,
  parseSpecificationState,
  parseTaskRunState,
  serializeRunRecord,
} from './codec';
import type { SpecificationExecutionRecord, TaskRunRecord } from './model';

const specRecord = (): SpecificationExecutionRecord => ({
  specId: 'spec-1',
  archetype: 'minimal',
  taskTypes: ['*'],
  run: {
    workflow: {
      id: 'spec-default',
      version: 1,
      revision: 'a'.repeat(64),
    },
    position: { state: 'not-started' },
    attempts: [],
    returns: [],
  },
});

const taskRunRecord = (): TaskRunRecord => ({
  specId: 'spec-1',
  taskId: 'local-store',
  run: {
    workflow: {
      id: 'task-default',
      version: 1,
      revision: 'b'.repeat(64),
    },
    position: { state: 'not-started' },
    attempts: [],
    returns: [],
  },
});

const corrupt = expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error;
/** The state and entry texts a run without attempts gets back from its parsed state. */
const whole = <T extends { run: object }>(state: T) => ({
  ...state,
  run: { ...state.run, attempts: [], returns: [] },
});

describe('persisted workflow state tolerance (#452)', () => {
  it('preserves unknown properties of a state across read-modify-write and rejects invalid known ones', () => {
    const specYaml = `${serializeRunRecord(specRecord()).state}retiredField: legacy\n`.replace(
      'state: not-started\n',
      'state: not-started\n    nestedExtra: keep-spec\n',
    );
    const parsedSpec = parseSpecificationState(specYaml).value;
    expect(parsedSpec.specId).toBe('spec-1');
    const rewrittenSpec = serializeRunRecord({ ...whole(parsedSpec), archetype: 'updated' }).state;
    expect(rewrittenSpec).toContain('retiredField: legacy');
    expect(rewrittenSpec).toContain('nestedExtra: keep-spec');
    expect(parseSpecificationState(rewrittenSpec).value.archetype).toBe('updated');
    expect(() =>
      parseSpecificationState(specYaml.replace('state: not-started', 'state: bogus')),
    ).toThrow(corrupt);

    const taskYaml = `${serializeRunRecord(taskRunRecord()).state}retiredField: legacy\n`;
    const parsedTask = parseTaskRunState(taskYaml).value;
    expect(parsedTask.taskId).toBe('local-store');
    expect(serializeRunRecord({ ...whole(parsedTask), specId: 'spec-2' }).state).toContain(
      'retiredField: legacy',
    );
    expect(() => parseTaskRunState(taskYaml.replace('version: 4', 'version: 99'))).toThrow(corrupt);
  });

  it('preserves unknown properties of a history entry', () => {
    const attempt = {
      step: 'review',
      attempt: 1,
      sequence: 1,
      startedAt: '2026-11-05T10:00:00.000Z',
      endedAt: '2026-11-05T10:00:01.000Z',
      outcome: { kind: 'interrupted' as const },
    };
    const text = serializeRunRecord({
      ...taskRunRecord(),
      run: { ...taskRunRecord().run, attempts: [attempt] },
    }).entries[0]!.text;
    const owner = { specId: 'spec-1', taskId: 'local-store' };
    const kept = parseRunEntry(`${text}retiredField: legacy\n`, owner, 1).value;

    expect(kept).toEqual({ ...attempt, retiredField: 'legacy' });
    expect(() => parseRunEntry(text.replace('kind: attempt', 'kind: other'), owner, 1)).toThrow(
      corrupt,
    );
  });

  it('reads an agent attempt with and without the model its provider reported', () => {
    const attempt = (reported: object) => ({
      step: 'review',
      attempt: 1,
      sequence: 1,
      startedAt: '2026-11-05T10:00:00.000Z',
      endedAt: '2026-11-05T10:00:01.000Z',
      actor: { class: 'agent' as const, details: { provider: 'claude', model: 'opus' } },
      hostData: {
        kind: 'agent-attempt' as const,
        attemptId: '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02',
        workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
        ...reported,
      },
      outcome: { kind: 'interrupted' as const },
    });
    const owner = { specId: 'spec-1', taskId: 'local-store' };
    for (const record of [attempt({}), attempt({ reportedModel: 'claude-opus-5-6' })]) {
      const { text } = serializeRunRecord({
        ...taskRunRecord(),
        run: { ...taskRunRecord().run, attempts: [record] },
      }).entries[0]!;

      expect(parseRunEntry(text, owner, 1).value).toEqual(record);
    }
  });

  it('names the migration for a run of the previous format', () => {
    const previous = serializeRunRecord(specRecord()).state.replace('version: 4', 'version: 3');

    expect(() => parseSpecificationState(previous)).toThrow(
      expect.objectContaining({
        code: 'WORKFLOW_STATE_CORRUPT',
        message: expect.stringContaining('split-run-history.mjs') as string,
      }) as Error,
    );
  });
});
