import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSpecFlowEngine } from '@nevo/specflow-engine';
import { bootstrapProjectHome } from '@nevo/specflow-engine/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEngineSessionEffects,
  workspaceExecutionIdentity,
} from '../../src/features/sessions/effects/engine';

let root = '';
afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    root = '';
  }
});

describe('createEngineSessionEffects.checkoutWriteLock', () => {
  it('tracks active writers per checkout and isolates distinct checkouts', async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nevo-has-active-writer-')));
    const checkoutA = join(root, 'checkout-a');
    const checkoutB = join(root, 'checkout-b');
    await mkdir(checkoutA);
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: checkoutA, windowsHide: true, stdio: 'pipe' });
    git('init', '-q');
    git('config', '--local', 'core.autocrlf', 'false');
    git('config', '--local', 'user.email', 'test@example.com');
    git('config', '--local', 'user.name', 'Test');
    await mkdir(join(checkoutA, '.nevo'));
    await writeFile(join(checkoutA, '.gitignore'), '.nevo/local/\n');
    await writeFile(join(checkoutA, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: true\n');
    await writeFile(join(checkoutA, 'README.md'), 'hello\n');
    git('add', '.');
    git('commit', '-qm', 'init');
    git('worktree', 'add', '-q', '-b', 'wt-b', checkoutB);

    await bootstrapProjectHome(checkoutA);
    const engine = await openSpecFlowEngine({ cwd: checkoutA });
    const effects = createEngineSessionEffects(engine);
    const sessionA = randomUUID();
    const sessionB = randomUUID();

    expect(await effects.checkoutWriteLock!(checkoutA)).toBeUndefined();
    expect(await effects.checkoutWriteLock!(checkoutB)).toBeUndefined();

    const claim = await effects.admit({
      invocationId: randomUUID(),
      sessionId: sessionA,
      binding: 'a'.repeat(64),
      workspace: checkoutA,
      workspaceIdentity: workspaceExecutionIdentity(engine),
    });

    // Checkout A is locked for other sessions, excluded for its own owner, and checkout B stays free.
    expect(await effects.checkoutWriteLock!(checkoutA)).toEqual({});
    expect(await effects.checkoutWriteLock!(checkoutA, { excludeSessionId: sessionB })).toEqual({});
    expect(
      await effects.checkoutWriteLock!(checkoutA, { excludeSessionId: sessionA }),
    ).toBeUndefined();
    expect(await effects.checkoutWriteLock!(checkoutB)).toBeUndefined();

    await claim.abandon();

    expect(await effects.checkoutWriteLock!(checkoutA)).toBeUndefined();
    expect(
      await effects.checkoutWriteLock!(checkoutA, { excludeSessionId: sessionB }),
    ).toBeUndefined();

    // A Git operation keeps every Session of its own checkout from writing.
    await writeFile(join(checkoutA, '.git/MERGE_HEAD'), 'x\n');
    expect(await effects.checkoutWriteLock!(checkoutA, { excludeSessionId: sessionA })).toEqual({
      gitOperation: { kind: 'merge', startedBy: 'git' },
    });
    expect(await effects.checkoutWriteLock!(checkoutB)).toBeUndefined();
  }, 20000);
});
