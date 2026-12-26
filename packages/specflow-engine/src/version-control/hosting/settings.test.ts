import { describe, expect, it } from 'vitest';

import { GitCapabilityError } from '../../git/errors';
import { parseGitWorktreePolicy } from '../worktrees/policy';

const project = (hosting: unknown) => ({ git: { enabled: true, hosting } });
const local = (hosting: unknown) => ({ git: { hosting } });

function refusalOf(read: () => unknown): string {
  try {
    read();
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return error.message;
    }
  }

  throw new Error('The settings were accepted.');
}

describe('git.hosting', () => {
  it('is absent when no file sets it', () => {
    expect(parseGitWorktreePolicy({ git: { enabled: true } })).not.toHaveProperty('hosting');
    expect(parseGitWorktreePolicy({})).not.toHaveProperty('hosting');
  });

  it('takes each value from the local file first', () => {
    const { hosting } = parseGitWorktreePolicy(
      project({ provider: 'github', host: 'Git.Example.com' }),
      local({ host: 'github.com', tokenEnv: { 'GIT.example.com:8443': 'SPECFLOW_GIT_TOKEN' } }),
    );

    expect(hosting).toEqual({
      provider: 'github',
      host: 'github.com',
      tokenEnv: { 'git.example.com:8443': 'SPECFLOW_GIT_TOKEN' },
    });
  });

  it('applies the local file of a project without a git section', () => {
    expect(parseGitWorktreePolicy({}, local({ provider: 'none' })).hosting).toEqual({
      provider: 'none',
    });
  });

  it('refuses tokenEnv in the shared file and says where it belongs', () => {
    expect(
      refusalOf(() => parseGitWorktreePolicy(project({ tokenEnv: { 'github.com': 'A' } }))),
    ).toContain('.nevo/local/config.yaml');
  });

  it('refuses a pasted token without repeating it', () => {
    const token = 'ghp_abcDEF123';

    for (const hosting of [
      { tokenEnv: { 'github.com': token } },
      { tokenEnv: { [token]: 'A' } },
      { tokenEnv: token },
      { host: `${token}@github.com` },
      { provider: token },
      { [token]: 'A' },
    ]) {
      expect(refusalOf(() => parseGitWorktreePolicy({}, local(hosting)))).not.toContain(token);
    }
  });

  it.each(['https://git.example.com', 'git.example.com/path', 'a b', '', '-git.example.com', 7])(
    'refuses the host %s',
    (host) => {
      expect(refusalOf(() => parseGitWorktreePolicy(project({ host })))).toContain('host name');
    },
  );
});
