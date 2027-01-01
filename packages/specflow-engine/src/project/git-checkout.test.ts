import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { areGitIgnored, isGitIgnored } from './git-checkout';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
});

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'specflow-ignore-'));
  dirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  writeFileSync(join(dir, '.gitignore'), '*.log\n!important.log\n.nevo/local/\n', 'utf8');
  mkdirSync(join(dir, 'nested'), { recursive: true });
  writeFileSync(join(dir, 'nested', '.gitignore'), '*.tmp\n', 'utf8');
  writeFileSync(join(dir, '.git', 'info', 'exclude'), 'secret.txt\n', 'utf8');
  writeFileSync(join(dir, 'tracked.log'), 'tracked\n', 'utf8');
  execFileSync('git', ['add', '-f', 'tracked.log'], { cwd: dir });
  execFileSync('git', ['add', '.gitignore', 'nested/.gitignore'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });

  return dir;
}

describe('areGitIgnored via check-ignore --stdin -z (#616)', () => {
  it('What: batched ignore evaluation; When: checking ignored, negated, nested, info/exclude, tracked, and spaced paths; Expected: spawns 1 Git process and matches Git semantics', async () => {
    const dir = createRepo();
    const paths = [
      'debug.log',
      'important.log',
      'nested/cache.tmp',
      'secret.txt',
      'tracked.log',
      'with space/file name.log',
      '.nevo/local/config.yaml',
      'src/app.ts',
    ];

    const spawns: string[][] = [];
    const listener = (m: unknown) => spawns.push([...(m as { args: readonly string[] }).args]);
    subscribe('nevo.specflow.engine.git-process', listener);
    let res: boolean[];
    try {
      res = await areGitIgnored(dir, paths);
    } finally {
      unsubscribe('nevo.specflow.engine.git-process', listener);
    }

    expect(spawns).toHaveLength(1);
    expect(spawns[0]).toEqual(['check-ignore', '--stdin', '-z']);
    expect(res).toEqual([
      true, // debug.log
      false, // !important.log
      true, // nested/cache.tmp
      true, // secret.txt (info/exclude)
      false, // tracked.log (tracked files are not ignored by check-ignore without --no-index)
      true, // with space/file name.log
      true, // .nevo/local/config.yaml
      false, // src/app.ts
    ]);
  });

  it('What: external .gitignore mutation; When: .gitignore is modified between calls; Expected: next call reflects updated ignore rules immediately', async () => {
    const dir = createRepo();
    expect(await isGitIgnored(dir, 'extra.bin')).toBe(false);

    writeFileSync(join(dir, '.gitignore'), '*.log\n!important.log\n.nevo/local/\n*.bin\n', 'utf8');
    expect(await isGitIgnored(dir, 'extra.bin')).toBe(true);
  });

  it('What: NUL byte rejection; When: path contains NUL byte; Expected: rejects explicitly', async () => {
    const dir = createRepo();
    await expect(areGitIgnored(dir, ['bad\0path'])).rejects.toThrow(/NUL/u);
  });
});
