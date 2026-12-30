import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getFileInfo } from 'prettier';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { writeSpecificationManifestFixture } from '../../test/support/manifest-fixture';
import { createFilesystemWorkflowStore } from '../workflow/state/filesystem-store';
import {
  agentNote,
  creating,
  endedAttempt,
  manifest,
  record,
  SPEC,
} from '../workflow/state/store-contract.test-support';
import { listWorkspaceSpecifications } from './repository';
import { validateSpecificationFolders } from './validate-folders';

const PAYMENTS = 'specs/active/payments';
const NOTE = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b';
let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'specs-validate-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

async function change(path: string, from: string, to: string) {
  const text = await readFile(join(root, path), 'utf8');
  expect(text).toContain(from);
  await write(path, text.replace(from, to));
}

/** A Specification at work, with a run that has a history, two Tasks and a note, as the Engine writes them. */
async function payments() {
  await writeSpecificationManifestFixture(root, { slug: 'payments', specId: SPEC });
  await write(`${PAYMENTS}/overview.md`, '# Payments\n');
  const { run, ...specification } = record('requirements');
  await createFilesystemWorkflowStore({
    stateRoot: join(root, 'state'),
    specificationDirectory: () => Promise.resolve(join(root, PAYMENTS)),
  }).apply(SPEC, {
    specification: {
      expected: null,
      next: { ...specification, run: { ...run, attempts: [endedAttempt(1)] } },
    },
    ...creating([manifest('api'), manifest('web')]),
    notes: [agentNote(NOTE, '2026-12-30T10:00:00.000Z')],
  });
}

/** `severity source [code]` of each problem. */
async function found() {
  const { problems, hasErrors } = await validateSpecificationFolders(root);
  expect(hasErrors).toBe(problems.some(({ severity }) => severity === 'error'));

  return problems.map(({ severity, source, code }) => `${severity} ${source} [${code}]`);
}

describe('the Specifications of a checkout', () => {
  it('are valid as the Engine writes them, and also when there are none', async () => {
    expect(await validateSpecificationFolders(root)).toEqual({
      specifications: 0,
      problems: [],
      hasErrors: false,
    });

    await payments();
    await writeSpecificationManifestFixture(root, { slug: 'orders', location: 'archive' });
    await write('specs/archive/orders/overview.md', '# Orders\n');
    await write('specs/active/README.md', 'Text');
    expect(await validateSpecificationFolders(root)).toEqual({
      specifications: 2,
      problems: [],
      hasErrors: false,
    });
  });

  it('are checked where Prettier does not look, and a broken manifest is named', async () => {
    const repository = fileURLToPath(new URL('../../../../', import.meta.url));
    const isIgnored = async (path: string) =>
      (
        await getFileInfo(join(repository, path), {
          ignorePath: join(repository, '.prettierignore'),
        })
      ).ignored;
    const broken = 'specs/archive/orders/specification.yaml';
    await payments();
    await write(broken, 'id:   orders\ntitle: [\n');

    expect(await isIgnored(broken)).toBe(true);
    expect(await isIgnored(`${PAYMENTS}/overview.md`)).toBe(true);
    expect(await isIgnored('specs/README.md')).toBe(false);
    expect(await isIgnored('specs/active/README.md')).toBe(false);
    expect(await found()).toEqual([`error ${broken} [SPEC_SOURCE_INVALID]`]);
  });

  it.each([
    ['.execution/specification.yaml', 'state: ready', 'state: unheard'],
    ['.execution/tasks/api.yaml', 'taskId: api', 'taskId: "API?"'],
    ['.execution/history/specification/000001.yaml', 'sequence: 1', 'sequence: 7'],
    ['tasks/index.yaml', 'tasks:', 'work:'],
    ['tasks/web/task.yaml', 'status: ready', 'status: great'],
    [`.execution/notes/${NOTE}.yaml`, 'kind: issue', 'kind: song'],
  ])('fail for a damaged %s', async (file, from, to) => {
    await payments();
    await change(`${PAYMENTS}/${file}`, from, to);

    expect(await found()).toEqual([`error ${PAYMENTS}/${file} [WORKFLOW_STATE_CORRUPT]`]);
  });

  it('fail when the files of a run do not fit together', async () => {
    await payments();
    await rm(join(root, PAYMENTS, '.execution/history/tasks/api/workflow.yaml'));
    // The Engine does not read a leftover of another tool, so it is not the cause.
    await write(`${PAYMENTS}/.execution/tasks/api.yaml.orig`, 'taskId: [');

    const { problems } = await validateSpecificationFolders(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ severity: 'error', source: PAYMENTS });
    expect(problems[0]!.message).toContain('.execution/history/tasks/api/workflow.yaml');
  });

  it('fail when two have the same id or folder name, active and archived', async () => {
    await payments();
    await writeSpecificationManifestFixture(root, {
      slug: 'payments',
      specId: SPEC,
      location: 'archive',
    });
    await write('specs/archive/payments/overview.md', '# Payments\n');

    const conflict = 'error specs/archive/payments/specification.yaml [SPEC_CONFLICT]';
    expect(await found()).toEqual([conflict, conflict]);
  });

  it('only warn of what the Engine reads and shows', async () => {
    await payments();
    await rm(join(root, PAYMENTS, 'overview.md'));
    await rename(join(root, PAYMENTS, 'tasks/web'), join(root, PAYMENTS, 'tasks/shop'));
    await change(
      `${PAYMENTS}/tasks/api/task.yaml`,
      'dependsOn: []',
      'dependsOn:\n  - web\ncontext:\n  - kind: specification-document\n    id: design\n    required: true',
    );

    expect((await found()).sort()).toEqual([
      `warning ${PAYMENTS}/.execution/tasks/web.yaml [task-broken]`,
      `warning ${PAYMENTS}/overview.md [document-missing]`,
      `warning ${PAYMENTS}/tasks/api/task.yaml [context-missing]`,
      `warning ${PAYMENTS}/tasks/api/task.yaml [task-dependency]`,
      `warning ${PAYMENTS}/tasks/index.yaml [task-dangling]`,
      `warning ${PAYMENTS}/tasks/shop [task-unregistered]`,
    ]);
    // The Engine still lists it.
    expect(await listWorkspaceSpecifications(root)).toHaveLength(1);
  });
});
