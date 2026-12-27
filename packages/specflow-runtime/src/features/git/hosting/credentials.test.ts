import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { localEnvironment } from '../../../config/local-environment';

import { readHostingCredential, type ProgramRunner } from './credentials';
import { HOSTING_PROVIDERS } from './registry';

const { program } = HOSTING_PROVIDERS[0]!;
const TOKEN = 'token-of-the-login';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the token of a Git host', () => {
  it('is the one in the variable of exactly this host, without asking the program', async () => {
    const run = vi.fn<ProgramRunner>();
    const settings = { tokenEnv: { 'a.example.com': 'TOKEN_A', 'b.example.com': 'TOKEN_B' } };
    const environment = { TOKEN_A: ' for-a\n', TOKEN_B: 'for-b' };

    expect(
      await readHostingCredential('a.example.com', settings, program, environment, run),
    ).toEqual({ kind: 'variable', variable: 'TOKEN_A', token: 'for-a' });
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['is not set', undefined],
    ['is blank', '  '],
    ['cannot be a header value', 'two\nlines'],
  ])('is absent, not the one of the login, when the configured variable %s', async (_, value) => {
    const run = vi.fn<ProgramRunner>().mockResolvedValue(TOKEN);

    expect(
      await readHostingCredential(
        'github.com',
        { tokenEnv: { 'github.com': 'MY_TOKEN' } },
        program,
        { MY_TOKEN: value },
        run,
      ),
    ).toEqual({ kind: 'variable', variable: 'MY_TOKEN' });
    expect(run).not.toHaveBeenCalled();
  });

  it('never uses the variable of another host: the program answers for this one', async () => {
    const run = vi.fn<ProgramRunner>().mockResolvedValue(undefined);
    const settings = { tokenEnv: { 'github.com': 'MY_TOKEN' } };

    expect(
      await readHostingCredential('git.example.com', settings, program, { MY_TOKEN: 'x' }, run),
    ).toEqual({ kind: 'program' });
  });

  it('is found in .nevo/local/.env, and that file does not reach the program', async () => {
    vi.stubEnv('TEST_KEPT', 'kept');
    const root = await mkdtemp(join(tmpdir(), 'specflow-token-'));
    try {
      await mkdir(join(root, '.nevo/local'), { recursive: true });
      await writeFile(join(root, '.nevo/local/.env'), 'MY_TOKEN=from-the-file\nOTHER_KEY=key\n');
      const settings = { tokenEnv: { 'github.com': 'MY_TOKEN' } };
      const environment = localEnvironment(root);
      const run = vi.fn<ProgramRunner>().mockResolvedValue(TOKEN);

      expect(
        await readHostingCredential('github.com', settings, program, environment, run),
      ).toMatchObject({ token: 'from-the-file' });

      await readHostingCredential('git.example.com', settings, program, environment, run);
      const given = run.mock.lastCall![2];
      expect(Object.keys(given)).toContain('TEST_KEPT');
      expect(Object.keys(given)).not.toContain('OTHER_KEY');
      expect(Object.values(given)).not.toContain('from-the-file');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('runs the program without any variable that holds a token', async () => {
    const run = vi.fn<ProgramRunner>().mockResolvedValue(`${TOKEN}\n`);
    const tokens = [
      'GH_TOKEN',
      'GITHUB_TOKEN',
      'GH_ENTERPRISE_TOKEN',
      'GITHUB_ENTERPRISE_TOKEN',
      'OTHER_HOST',
    ];
    for (const name of tokens) {
      vi.stubEnv(name, 'secret');
    }

    vi.stubEnv('TEST_KEPT', 'kept');
    const settings = { tokenEnv: { 'git.example.com': 'OTHER_HOST' } };

    expect(await readHostingCredential('github.com', settings, program, process.env, run)).toEqual({
      kind: 'program',
      token: TOKEN,
    });
    const [command, args, environment] = run.mock.lastCall!;
    expect([command, ...args]).toEqual(['gh', 'auth', 'token', '--hostname', 'github.com']);
    expect(environment).toMatchObject({ TEST_KEPT: 'kept' });
    for (const name of tokens) {
      expect(environment).not.toHaveProperty(name);
    }
  });

  it('is absent when the program is not installed', async () => {
    const missing = { ...program, command: 'specflow-no-such-program' };

    expect(await readHostingCredential('github.com', {}, missing, process.env)).toEqual({
      kind: 'program',
    });
  });
});
