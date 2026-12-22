import { describe, expect, it } from 'vitest';

import {
  parseSpecificationRecord,
  parseTaskRunRecord,
  serializeSpecificationRecord,
  serializeTaskRunRecord,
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

describe('persisted workflow state tolerance (#452)', () => {
  it('tolerates unknown properties in specification and task run records while rejecting invalid known fields', () => {
    const specYaml = `${serializeSpecificationRecord(specRecord())}retiredField: legacy\n`;
    expect(parseSpecificationRecord(specYaml).specId).toBe('spec-1');
    expect(() =>
      parseSpecificationRecord(specYaml.replace('state: not-started', 'state: bogus')),
    ).toThrow(expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }));

    const taskYaml = `${serializeTaskRunRecord(taskRunRecord())}retiredField: legacy\n`;
    expect(parseTaskRunRecord(taskYaml).taskId).toBe('local-store');
    expect(() => parseTaskRunRecord(taskYaml.replace('version: 3', 'version: 99'))).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }),
    );
  });
});
