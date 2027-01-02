import { spawn } from 'node:child_process';

function execGit(cwd, args, stdinData = undefined, fsmonitor = '') {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const child = spawn(
      'git',
      ['-c', `core.fsmonitor=${fsmonitor}`, '-c', 'log.showSignature=false', ...args],
      {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: [stdinData !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      },
    );
    const out = [];
    let err = '';
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: err,
        ms: performance.now() - t0,
      });
    });
    if (stdinData !== undefined) {
      child.stdin.end(stdinData);
    }
  });
}

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);

  return {
    med: +s[Math.floor(s.length / 2)].toFixed(2),
    p90: +s[Math.floor(s.length * 0.9)].toFixed(2),
    p95: +s[Math.floor(s.length * 0.95)].toFixed(2),
    sum: +s.reduce((a, b) => a + b, 0).toFixed(2),
  };
}

async function benchCheckIgnore(label, cwd, paths) {
  // 1. Individual calls (50 paths)
  const indTimes = [];
  let indIgnored = 0;
  const wallInd0 = performance.now();
  for (const p of paths) {
    const r = await execGit(cwd, ['check-ignore', '-q', '--', p]);
    indTimes.push(r.ms);
    if (r.code === 0) {
      indIgnored++;
    }
  }

  const wallInd = performance.now() - wallInd0;

  // 2. Batched --stdin -z (1 call for 50 paths)
  const stdinBuf = Buffer.from(paths.join('\0') + '\0', 'utf8');
  const batchTimes = [];
  let batchIgnored = 0;
  for (let i = 0; i < 10; i++) {
    const r = await execGit(cwd, ['check-ignore', '--stdin', '-z'], stdinBuf);
    batchTimes.push(r.ms);
    if (i === 0) {
      const items = r.stdout.split('\0').filter(Boolean);
      batchIgnored = items.length;
    }
  }

  const stInd = stats(indTimes);
  const stBatch = stats(batchTimes);
  console.log(`\n=== PoC check-ignore (${label}, ${paths.length} paths) ===`);
  console.log(
    `  Individual (${paths.length} procs): wall=${wallInd.toFixed(1)}ms | sum=${stInd.sum}ms | med=${stInd.med}ms | p90=${stInd.p90}ms | ignored=${indIgnored}`,
  );
  console.log(
    `  Batch --stdin -z (1 proc): cold=${batchTimes[0].toFixed(1)}ms | med=${stBatch.med}ms | p90=${stBatch.p90}ms | ignored=${batchIgnored}`,
  );
}

async function benchFsmonitor(label, cwd) {
  // Off
  const offTimes = [];
  for (let i = 0; i < 10; i++) {
    const r = await execGit(cwd, ['status', '--porcelain=v2', '--branch'], undefined, '');
    offTimes.push(r.ms);
  }

  // On (warm up daemon first)
  const coldOn = await execGit(cwd, ['status', '--porcelain=v2', '--branch'], undefined, 'true');
  const onTimes = [];
  for (let i = 0; i < 10; i++) {
    const r = await execGit(cwd, ['status', '--porcelain=v2', '--branch'], undefined, 'true');
    onTimes.push(r.ms);
  }

  // Stop daemon so we leave environment clean
  await execGit(cwd, ['fsmonitor--daemon', 'stop'], undefined, 'true').catch(() => {});

  const stOff = stats(offTimes);
  const stOn = stats(onTimes);
  console.log(`\n=== PoC fsmonitor (${label}) ===`);
  console.log(
    `  core.fsmonitor= (OFF): cold=${offTimes[0].toFixed(1)}ms | med=${stOff.med}ms | p90=${stOff.p90}ms | p95=${stOff.p95}ms`,
  );
  console.log(
    `  core.fsmonitor=true (ON): cold=${coldOn.ms.toFixed(1)}ms | med=${stOn.med}ms | p90=${stOn.p90}ms | p95=${stOn.p95}ms`,
  );
}

async function main() {
  const nevoPaths = [
    '.nevo/local/state/sessions/sessions.sqlite',
    '.nevo/local/config.yaml',
    '.nevo/config.yaml',
    'NEvo.sln',
    'AGENTS.md',
    'src/NEvo.Core/NEvo.Core.csproj',
    'bin/Debug/net10.0/test.dll',
    'obj/project.assets.json',
    'web/iam/node_modules/vitest/index.js',
    'web/iam/package.json',
  ];
  // Repeat to 50 realistic paths
  const nevo50 = Array.from({ length: 50 }, (_, i) => nevoPaths[i % nevoPaths.length]);
  await benchCheckIgnore('NEvo', 'd:/repos/git/nevo', nevo50);

  const sfPaths = [
    '.nevo/local/config.yaml',
    'node_modules/vitest/index.js',
    'packages/specflow-engine/src/git/process-shared.ts',
    'packages/specflow-engine/dist/index.js',
    'package.json',
  ];
  const sf50 = Array.from({ length: 50 }, (_, i) => sfPaths[i % sfPaths.length]);
  await benchCheckIgnore(
    'SpecFlow worktree',
    'd:/repos/git/nevo-specflow-worktrees/spike-git-processes',
    sf50,
  );

  await benchFsmonitor('NEvo (main repo)', 'd:/repos/git/nevo');
  await benchFsmonitor(
    'SpecFlow (linked worktree)',
    'd:/repos/git/nevo-specflow-worktrees/spike-git-processes',
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
