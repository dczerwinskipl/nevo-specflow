import { describe, expect, it } from 'vitest';

import { isSpecFlowRecord } from './records';

const SPEC = 'specs/active/sso';

describe('isSpecFlowRecord', () => {
  it('is the manifest, the run records, the Task index and each Task manifest, by file', () => {
    const record = (path: string) => isSpecFlowRecord(path, SPEC);

    expect(record(`${SPEC}/specification.yaml`)).toBe(true);
    expect(record(`${SPEC}/.execution/tasks/login.yaml`)).toBe(true);
    expect(record(`${SPEC}/.execution/history/tasks/login/000001.yaml`)).toBe(true);
    expect(record(`${SPEC}/tasks/index.yaml`)).toBe(true);
    expect(record(`${SPEC}/tasks/login/task.yaml`)).toBe(true);
    // A Task's content and documents are an agent's work, registered or not.
    expect(record(`${SPEC}/tasks/login/task.md`)).toBe(false);
    expect(record(`${SPEC}/tasks/login/notes/x.md`)).toBe(false);
    expect(record(`${SPEC}/tasks/login/notes/task.yaml`)).toBe(false);
    // Another file of the folder, another folder: never a record.
    expect(record(`${SPEC}/notes.txt`)).toBe(false);
    expect(record('specs/active/other/specification.yaml')).toBe(false);
    expect(record('src/specification.yaml')).toBe(false);
  });
});
