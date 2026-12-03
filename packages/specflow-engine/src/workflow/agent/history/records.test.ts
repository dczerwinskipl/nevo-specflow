import { describe, expect, it } from 'vitest';

import { isSpecFlowRecord } from './records';

const SPEC = 'specs/active/sso';

describe('isSpecFlowRecord', () => {
  it("is the manifest, the execution state and the Task files of the Specification's folder", () => {
    const registered = new Set([`${SPEC}/tasks/login/task.md`]);
    const record = (path: string) => isSpecFlowRecord(path, SPEC, registered);

    expect(record(`${SPEC}/specification.yaml`)).toBe(true);
    expect(record(`${SPEC}/.execution/tasks/login.yaml`)).toBe(true);
    expect(record(`${SPEC}/tasks/index.yaml`)).toBe(true);
    // A registered document, another file of the folder, another folder: never a record.
    expect(record(`${SPEC}/tasks/login/task.md`)).toBe(false);
    expect(record(`${SPEC}/notes.txt`)).toBe(false);
    expect(record('specs/active/other/specification.yaml')).toBe(false);
    expect(record('src/specification.yaml')).toBe(false);
  });
});
