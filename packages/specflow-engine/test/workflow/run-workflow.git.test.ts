import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { finishStep } from '../../src/workflow/operations/finish';
import {
  memoryDependencies,
  owner,
  positionOf,
  seedExecutionCatalogue,
  SPEC,
  specification,
  startSpecification,
} from '../../src/workflow/operations/operations.test-support';
import { createFilesystemWorkflowStore } from '../../src/workflow/state/filesystem-store';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

let folder: string;
let origin: string;

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'run-workflow-')));
  origin = await createGitTestProject('run-workflow-origin-', 'runtime: {}\n');
});

afterEach(async () => {
  for (const path of [folder, origin]) {
    await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

const storeOf = (checkout: string, state: string, directory: string) =>
  createFilesystemWorkflowStore({
    stateRoot: join(folder, state),
    specificationDirectory: () => Promise.resolve(join(checkout, directory)),
  });

it('a run goes on in another clone, with CRLF files and other definitions, and stays readable in the archive', async () => {
  const catalogue = await seedExecutionCatalogue();
  const active = 'specs/active/one';
  await mkdir(join(origin, active), { recursive: true });
  await startSpecification(
    { ...memoryDependencies(catalogue), store: storeOf(origin, 'a', active) },
    owner,
  );
  git(origin, 'add', '-A');
  commitStaged(origin, 'started');

  const clone = join(folder, 'clone');
  git(folder, 'clone', '-q', '-c', 'core.autocrlf=true', origin, clone);
  const elsewhere = {
    ...memoryDependencies({ ...catalogue, workflow: () => undefined }),
    store: storeOf(clone, 'b', active),
  };
  await finishStep(elsewhere, {
    subject: specification,
    step: 'requirements',
    attempt: 1,
    input: {},
    actor: owner,
  });

  expect(await positionOf(elsewhere, specification)).toEqual({
    state: 'ready',
    step: 'specification',
  });
  // The finish wrote the state and one entry; the definition is the file the first start committed.
  expect(git(clone, 'status', '--porcelain', '--untracked-files=all').split('\n')).toEqual([
    `M ${active}/.execution/specification.yaml`,
    `?? ${active}/.execution/history/specification/000001.yaml`,
  ]);

  const archive = 'specs/archive/one';
  await mkdir(join(clone, 'specs/archive'), { recursive: true });
  git(clone, 'mv', active, archive);
  const archived = await storeOf(clone, 'c', archive).read(SPEC);
  expect(archived.specification?.value.run.definition).toEqual(
    catalogue.workflow('specification-standard'),
  );
});
