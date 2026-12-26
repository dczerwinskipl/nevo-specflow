import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { projectProviderEnvironment } from '../features/sessions';
import { localEnvironment, parseLocalEnvironment } from './local-environment';

let root = '';
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nevo-local-environment-'));
  await mkdir(join(root, '.nevo', 'local'), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('takes values as they are written', () => {
  expect(
    Object.fromEntries(
      parseLocalEnvironment(
        '\uFEFF# keys\r\nA=one\r\n  B = two words \nC="quoted"\nD=$A#x\nE=\nnot a line\nF=a=b\n1G=x',
      ),
    ),
  ).toEqual({ A: 'one', B: 'two words', C: 'quoted', D: '$A#x', E: '', F: 'a=b' });
});

it('reads a key that is added, changed or removed while the Runtime runs', async () => {
  const file = join(root, '.nevo', 'local', '.env');
  const environment = localEnvironment(root, { SET: 'from the process', EMPTY: '' });
  expect(environment.PIXABAY_API_KEY).toBeUndefined();
  await writeFile(file, 'PIXABAY_API_KEY=first\nSET=from the file\nEMPTY=from the file');
  expect(environment.PIXABAY_API_KEY).toBe('first');
  expect(environment.SET).toBe('from the process');
  expect(environment.EMPTY).toBe('');
  await writeFile(file, 'PIXABAY_API_KEY=second');
  expect(environment.PIXABAY_API_KEY).toBe('second');
  await rm(file);
  expect(environment.PIXABAY_API_KEY).toBeUndefined();
});

it('reaches no provider, neither from the file nor from the environment of the Runtime', async () => {
  await writeFile(join(root, '.nevo', 'local', '.env'), 'PIXABAY_API_KEY=secret');
  const environment = localEnvironment(root);
  expect(environment.PIXABAY_API_KEY).toBe('secret');
  expect(process.env.PIXABAY_API_KEY).toBeUndefined();
  for (const host of [environment, { ...process.env, PIXABAY_API_KEY: 'secret' }]) {
    expect(JSON.stringify(projectProviderEnvironment({ host }))).not.toContain('secret');
  }
});
