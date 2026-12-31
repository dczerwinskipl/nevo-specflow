import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { startRuntime } from '../../../packages/specflow-runtime/dist/index.js';

function createTempRepo() {
  const root = mkdtempSync(join(tmpdir(), 'specflow-idle-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'spike@example.com'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Spike'], { cwd: root });
  mkdirSync(join(root, '.nevo', 'local'), { recursive: true });
  writeFileSync(
    join(root, '.nevo', 'config.yaml'),
    [
      'git:',
      '  enabled: true',
      'runtime:',
      '  server:',
      '    host: 127.0.0.1',
      '    port: 49155',
      '    tls:',
      '      enabled: false',
      '  authentication:',
      '    mode: none',
      '    providers:',
      '      password:',
      '        enabled: false',
      '      oidc:',
      '        instances: {}',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(join(root, '.nevo', 'local', 'config.yaml'), '{}\n', 'utf8');
  writeFileSync(join(root, 'README.md'), '# Spike\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: root });

  return root;
}

describe('spike runtime idle & parallel HTTP', () => {
  it('measures 5 minutes of Runtime idle (no UI vs 3 SSE clients)', async () => {
    const root = createTempRepo();
    const events = [];
    const listener = (m) => events.push(m);
    subscribe('nevo.specflow.engine.git-process-end', listener);

    const tStart = performance.now();
    const handle = await startRuntime({
      projectRoot: root,
      projectConfigPath: join(root, '.nevo', 'config.yaml'),
      localConfigPath: join(root, '.nevo', 'local', 'config.yaml'),
    });
    const startupWall = performance.now() - tStart;
    const startupEvents = events.splice(0);
    console.log(
      `[RUNTIME] Startup: wall=${startupWall.toFixed(1)}ms | procs=${startupEvents.length} | sumGit=${startupEvents.reduce((a, b) => a + b.durationMs, 0).toFixed(1)}ms`,
    );

    try {
      await new Promise((r) => setTimeout(r, 150_000));
      const idleNoUi = events.splice(0);
      console.log(
        `[RUNTIME] Idle 150s (0 clients): procs=${idleNoUi.length} | sumGit=${idleNoUi.reduce((a, b) => a + b.durationMs, 0).toFixed(1)}ms`,
      );

      const ac = new AbortController();
      const streams = [0, 1, 2].map(() =>
        fetch(`${handle.address}/api/operations/events`, { signal: ac.signal }).catch(
          () => undefined,
        ),
      );
      await new Promise((r) => setTimeout(r, 150_000));
      ac.abort();
      await Promise.all(streams);
      const idleWithUi = events.splice(0);
      console.log(
        `[RUNTIME] Idle 150s (3 open SSE clients): procs=${idleWithUi.length} | sumGit=${idleWithUi.reduce((a, b) => a + b.durationMs, 0).toFixed(1)}ms`,
      );
    } finally {
      await handle.close();
      unsubscribe('nevo.specflow.engine.git-process-end', listener);
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    }
  }, 360_000);
});
