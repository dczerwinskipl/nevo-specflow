import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { withRuntimeEntries } from '../providers/process/environment';
import { AGENT_GIT_ENVIRONMENT } from './agent-git-environment';

let root = '';
afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true });
  }
});

describe("a write Turn's Git configuration", () => {
  it('turns automatic gc and maintenance off for the agent only, over the repository config', async () => {
    root = await mkdtemp(join(tmpdir(), 'agent-git-env-'));
    const git = (env: NodeJS.ProcessEnv, ...args: string[]) =>
      execFileSync('git', args, { cwd: root, encoding: 'utf8', env }).trim();
    git(process.env, 'init', '-q');
    git(process.env, 'config', 'gc.auto', '6700');
    const agent = withRuntimeEntries(
      { values: { PATH: process.env.PATH ?? '' }, sources: { PATH: 'platform' } },
      AGENT_GIT_ENVIRONMENT,
    ).values;

    expect(git({ ...process.env, ...agent }, 'config', 'gc.auto')).toBe('0');
    expect(git({ ...process.env, ...agent }, 'config', 'maintenance.auto')).toBe('false');
    // The repository's own config is untouched.
    expect(git(process.env, 'config', '--local', 'gc.auto')).toBe('6700');
  });

  it('admits only the Git config entries and NEVO_ names as runtime entries', () => {
    const base = { values: {}, sources: {} };
    expect(() => withRuntimeEntries(base, { GIT_DIR: '/elsewhere' })).toThrow();
    expect(() => withRuntimeEntries(base, { GIT_CONFIG_GLOBAL: '/x' })).toThrow();
    expect(withRuntimeEntries(base, { GIT_CONFIG_KEY_0: 'gc.auto' }).values).toMatchObject({
      GIT_CONFIG_KEY_0: 'gc.auto',
    });
  });
});
