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
  it('tolerates and preserves top-level and nested unknown properties across read-modify-write while rejecting invalid known fields', () => {
    const specYaml = `${serializeSpecificationRecord(specRecord())}retiredField: legacy\n`.replace(
      'state: not-started\n',
      'state: not-started\n    nestedExtra: keep-spec\n',
    );
    const parsedSpec = parseSpecificationRecord(specYaml);
    expect(parsedSpec.specId).toBe('spec-1');
    const rewrittenSpec = serializeSpecificationRecord({ ...parsedSpec, archetype: 'updated' });
    expect(rewrittenSpec).toContain('retiredField: legacy');
    expect(rewrittenSpec).toContain('nestedExtra: keep-spec');
    expect(parseSpecificationRecord(rewrittenSpec).archetype).toBe('updated');
    expect(() =>
      parseSpecificationRecord(specYaml.replace('state: not-started', 'state: bogus')),
    ).toThrow(expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }));

    const taskYaml = `${serializeTaskRunRecord(taskRunRecord())}retiredField: legacy\n`.replace(
      'state: not-started\n',
      'state: not-started\n    nestedExtra: keep-task\n',
    );
    const parsedTask = parseTaskRunRecord(taskYaml);
    expect(parsedTask.taskId).toBe('local-store');
    const rewrittenTask = serializeTaskRunRecord({ ...parsedTask, specId: 'spec-2' });
    expect(rewrittenTask).toContain('retiredField: legacy');
    expect(rewrittenTask).toContain('nestedExtra: keep-task');
    expect(parseTaskRunRecord(rewrittenTask).specId).toBe('spec-2');
    expect(() => parseTaskRunRecord(taskYaml.replace('version: 3', 'version: 99'))).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }),
    );
  });
});
