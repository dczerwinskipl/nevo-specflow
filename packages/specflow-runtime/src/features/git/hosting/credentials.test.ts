import { describe, expect, it, vi } from 'vitest';

import { readHostingCredential, type ProgramRunner } from './credentials';
import { HOSTING_PROVIDERS } from './registry';

const { program } = HOSTING_PROVIDERS[0]!;
const TOKEN = 'token-of-the-login';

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

  it('runs the program without any variable that holds a token', async () => {
    const run = vi.fn<ProgramRunner>().mockResolvedValue(`${TOKEN}\n`);
    const environment = {
      PATH: '/bin',
      GH_TOKEN: '1',
      gh_token: '2',
      GITHUB_TOKEN: '3',
      GH_ENTERPRISE_TOKEN: '4',
      GITHUB_ENTERPRISE_TOKEN: '5',
      OTHER_HOST: '6',
    };
    const settings = { tokenEnv: { 'git.example.com': 'OTHER_HOST' } };

    expect(await readHostingCredential('github.com', settings, program, environment, run)).toEqual({
      kind: 'program',
      token: TOKEN,
    });
    expect(run).toHaveBeenCalledExactlyOnceWith(
      'gh',
      ['auth', 'token', '--hostname', 'github.com'],
      { PATH: '/bin' },
    );
  });

  it('is absent when the program is not installed', async () => {
    const missing = { ...program, command: 'specflow-no-such-program' };

    expect(await readHostingCredential('github.com', {}, missing, process.env)).toEqual({
      kind: 'program',
    });
  });
});
