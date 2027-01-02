#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const targetRepo = resolve(process.argv[2] ?? process.cwd());
if (!existsSync(targetRepo)) {
  console.error(`Repository not found: ${targetRepo}`);
  process.exit(1);
}

function execGit(cwd, args, stdinData = undefined, fsmonitor = '') {
  return new Promise((resolvePromise, rejectPromise) => {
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
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      resolvePromise({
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

class PersistentCatFile {
  constructor(cwd) {
    this.proc = spawn('git', ['-c', 'core.fsmonitor=', 'cat-file', '--batch-command', '--buffer'], {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.buf = Buffer.alloc(0);
    this.queue = [];
    this.proc.stdout.on('data', (chunk) => {
      this.buf = Buffer.concat([this.buf, chunk]);
      this.drain();
    });
  }
  drain() {
    while (this.queue.length > 0) {
      const nl = this.buf.indexOf(10);
      if (nl === -1) {
        return;
      }

      const parts = this.buf.slice(0, nl).toString('utf8').split(' ');
      if (parts[1] === 'missing') {
        this.buf = this.buf.slice(nl + 1);
        this.queue.shift().reject(new Error(`missing ${parts[0]}`));
        continue;
      }

      const size = Number(parts[2]);
      const needed = nl + 1 + size + 1;
      if (this.buf.length < needed) {
        return;
      }

      const body = this.buf.slice(nl + 1, nl + 1 + size);
      this.buf = this.buf.slice(needed);
      this.queue.shift().resolve(body);
    }
  }
  readObject(spec) {
    return new Promise((res, rej) => {
      this.queue.push({ resolve: res, reject: rej });
      this.proc.stdin.write(`contents ${spec}\nflush\n`);
    });
  }
  close() {
    this.proc.stdin.end();
    this.proc.kill();
  }
}

function summarize(arr) {
  const s = [...arr].sort((a, b) => a - b);

  return {
    med: +s[Math.floor(s.length / 2)].toFixed(2),
    p90: +s[Math.floor(s.length * 0.9)].toFixed(2),
    p95: +s[Math.floor(s.length * 0.95)].toFixed(2),
    avg: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2),
  };
}

async function bench(label, runs, fn) {
  const tCold = performance.now();
  await fn();
  const cold = +(performance.now() - tCold).toFixed(2);
  const warm = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    warm.push(performance.now() - t0);
  }

  const st = summarize(warm);
  console.log(
    `${label.padEnd(44)} | cold=${String(cold).padStart(7)}ms | med=${String(st.med).padStart(6)}ms | p90=${String(st.p90).padStart(6)}ms | p95=${String(st.p95).padStart(6)}ms`,
  );
}

async function main() {
  const ver = (await execGit(targetRepo, ['--version'])).stdout.trim();
  console.log(
    `Platform: ${process.platform} (${process.arch}) | Node: ${process.version} | ${ver}`,
  );
  console.log(`Repo: ${targetRepo}\n`);

  const head = (await execGit(targetRepo, ['rev-parse', 'HEAD'])).stdout.trim();
  const files = (await execGit(targetRepo, ['ls-tree', '-r', '--name-only', head])).stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .slice(0, 30);

  await bench('rev-parse --show-toplevel --git-common-dir', 15, () =>
    execGit(targetRepo, ['rev-parse', '--show-toplevel', '--git-common-dir']),
  );
  await bench('status --porcelain=v2 --branch (fsmon=OFF)', 10, () =>
    execGit(targetRepo, ['status', '--porcelain=v2', '--branch'], undefined, ''),
  );
  await bench('for-each-ref refs/heads', 10, () =>
    execGit(targetRepo, ['for-each-ref', 'refs/heads']),
  );
  await bench('worktree list --porcelain', 10, () =>
    execGit(targetRepo, ['worktree', 'list', '--porcelain']),
  );
  await bench('log -n 20 --oneline', 10, () =>
    execGit(targetRepo, ['log', '-n', '20', '--oneline']),
  );

  if (files.length > 0) {
    const stdinBuf = Buffer.from(files.join('\0') + '\0', 'utf8');
    await bench(`check-ignore --stdin -z (${files.length} paths)`, 10, () =>
      execGit(targetRepo, ['check-ignore', '--stdin', '-z'], stdinBuf),
    );
    await bench(`cat-file blob (${files.length} sequential procs)`, 5, async () => {
      for (const f of files) {
        await execGit(targetRepo, ['cat-file', 'blob', `${head}:${f}`]);
      }
    });
    const batch = new PersistentCatFile(targetRepo);
    await bench(`cat-file --batch-command (${files.length} objs, 1 proc)`, 5, () =>
      Promise.all(files.map((f) => batch.readObject(`${head}:${f}`))),
    );
    batch.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
