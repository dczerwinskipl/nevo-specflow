import { describe, expect, it } from 'vitest';

import type { TaskManifest } from '../../../tasks/resource/model';
import { attemptChangesOf } from './attempt';

const SPEC = 'specs/active/sso';

const task = (id: string, title: string): TaskManifest =>
  ({
    id,
    title,
    type: 'implementation',
    status: 'draft',
    dependsOn: [],
    origin: { kind: 'produced', step: 'breakdown', attempt: 1 },
    documents: [{ id: 'task', path: 'task.md', type: 'task' }],
  }) as unknown as TaskManifest;

describe('attemptChangesOf', () => {
  it('puts each path of a Specification attempt that created a Task in one group', () => {
    const login = task('login', 'Sign in with SSO');
    const changes = attemptChangesOf({
      specification: { directory: SPEC, documents: [`${SPEC}/overview.md`] },
      manifests: [login],
      produced: [login],
      paths: [
        `${SPEC}/overview.md`,
        `${SPEC}/overview.md`,
        `${SPEC}/notes.txt`,
        `${SPEC}/specification.yaml`,
        `${SPEC}/.execution/specification.yaml`,
        `${SPEC}/tasks/index.yaml`,
        `${SPEC}/tasks/login/task.yaml`,
        `${SPEC}/tasks/login/task.md`,
        `${SPEC}/tasks/login/sketch.txt`,
        'src/a.ts',
      ],
    });

    expect(changes).toEqual({
      directory: SPEC,
      // The new Task's document is the attempt's work, as the Specification's own.
      documents: [`${SPEC}/overview.md`, `${SPEC}/tasks/login/task.md`],
      tasks: [{ id: 'login', title: 'Sign in with SSO' }],
      // An unregistered file of the Specification or of a Task is a file, not a document.
      files: [`${SPEC}/notes.txt`, `${SPEC}/tasks/login/sketch.txt`, 'src/a.ts'],
      // SpecFlow's own records, by file: never the agent's work.
      state: [
        `${SPEC}/.execution/specification.yaml`,
        `${SPEC}/specification.yaml`,
        `${SPEC}/tasks/index.yaml`,
        `${SPEC}/tasks/login/task.yaml`,
      ],
    });
  });

  it("counts a Task attempt's own registered documents as documents", () => {
    const login = task('login', 'Sign in with SSO');
    const changes = attemptChangesOf({
      specification: { directory: SPEC, documents: [] },
      manifests: [login],
      produced: [],
      paths: [`${SPEC}/tasks/login/task.md`, `${SPEC}/.execution/tasks/login.yaml`],
      truncated: true,
    });

    expect(changes.documents).toEqual([`${SPEC}/tasks/login/task.md`]);
    expect(changes.state).toEqual([`${SPEC}/.execution/tasks/login.yaml`]);
    expect(changes.truncated).toBe(true);
  });
});
