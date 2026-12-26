import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { executeGit } from '../../git/process';
import type { ResolvedProjectHome } from '../../project/home/home';
import { readProjectGitPolicy } from './config';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'specflow-policy-'));
  vi.stubEnv('TEST_HOST_TOKEN', 'token-nobody-may-see');
  vi.stubEnv('TEST_OTHER', 'other');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

/** What a hook, a filter or a credential helper of Git would get. */
const environmentOfGit = async () =>
  (await executeGit(root, ['-c', 'alias.print-environment=!env', 'print-environment'])).stdout;

it('Git and what it starts do not get the variables with tokens of the Git host', async () => {
  await writeFile(join(root, 'config.yaml'), 'git: { enabled: true }');
  await writeFile(
    join(root, 'local.yaml'),
    'git: { hosting: { tokenEnv: { git.example.com: TEST_HOST_TOKEN } } }',
  );
  expect(await environmentOfGit()).toContain('token-nobody-may-see');

  await readProjectGitPolicy({
    project: {
      projectConfigPath: join(root, 'config.yaml'),
      localConfigPath: join(root, 'local.yaml'),
    },
  } as ResolvedProjectHome);

  const environment = await environmentOfGit();
  expect(environment).not.toContain('token-nobody-may-see');
  expect(environment).toContain('TEST_OTHER=other');
});
