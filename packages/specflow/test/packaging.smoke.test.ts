// The real process boundary: build + pack the product with the repository-pinned
// pnpm, install THAT tarball into an isolated prefix outside the workspace, and
// run the installed `nevo-specflow` **through its generated executable shim**.
//
// Nothing here resolves through the repository's own node_modules — the prefix
// lives in the OS temp dir and is installed with `--ignore-workspace`, and the
// bundle itself has no dependencies to resolve. Every `pnpm` runs from the repo
// root (which carries `packageManager`) so Corepack never downloads "latest".

import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import {
  mkdirSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addWorkspace,
  provisionLinkedWorkspaceIdentity,
  readWorkspaceRegistry,
  resolveProjectHome,
  updateWorkspaceRegistry,
  workspaceRegistryPath,
} from '../../specflow-engine/src/testing';
import { spawn as crossSpawn, spawnSync as crossSpawnSync } from 'cross-spawn';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPackagingWorkspace } from './packaging/workspace.test-support';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const pinnedPnpm = (
  JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { packageManager: string }
).packageManager.replace(/^pnpm@/, '');

function declaredDependencyVersion(packageName: string, dependencyName: string): string {
  const manifest = JSON.parse(
    readFileSync(join(repoRoot, 'packages', packageName, 'package.json'), 'utf8'),
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const version =
    manifest.dependencies?.[dependencyName] ?? manifest.devDependencies?.[dependencyName];
  if (!version || !/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error(
      `Expected a declared version for ${dependencyName} in ${packageName}/package.json.`,
    );
  }

  return version;
}

let tarball = '';
let version = '';
let prefix = '';
let binDir = '';
let runEnv: NodeJS.ProcessEnv = {};
let packagingWorkspace: ReturnType<typeof createPackagingWorkspace> | undefined;

beforeAll(() => {
  const prebuiltDir = process.env.NEVO_SPECFLOW_ARTIFACT_DIR;
  if (prebuiltDir) {
    const candidates = readdirSync(prebuiltDir)
      .filter((file) => file.endsWith('.tgz'))
      .map((file) => join(prebuiltDir, file));
    if (candidates.length !== 1 || !candidates[0]) {
      throw new Error(
        `Expected exactly one prebuilt .tgz in ${prebuiltDir}, found ${String(candidates.length)}.`,
      );
    }

    tarball = candidates[0];
  } else {
    // Build in a separately installed source snapshot: packaging rebuilds dependency
    // outputs that parallel package tests may still be importing in this checkout.
    packagingWorkspace = createPackagingWorkspace(repoRoot);
    const out = execFileSync(
      process.execPath,
      ['packages/specflow/packaging/bin.ts', 'pack', '--json'],
      {
        cwd: packagingWorkspace.root,
        encoding: 'utf8',
        timeout: 300_000,
      },
    );
    const parsed = JSON.parse(out.trim().split(/\r?\n/).filter(Boolean).pop() ?? '{}') as {
      tarball: string;
    };
    tarball = parsed.tarball;
  }

  prefix = mkdtempSync(join(tmpdir(), 'nevo-specflow-smoke-'));
  execFileSync('git', ['init', '-q'], { cwd: prefix });
  writeFileSync(
    join(prefix, 'package.json'),
    JSON.stringify({ name: 'nevo-specflow-smoke-host', version: '0.0.0', private: true }),
  );
  // pnpm run from repoRoot (pinned), directed at the prefix with --dir.
  const install = crossSpawnSync('pnpm', ['--dir', prefix, '--ignore-workspace', 'add', tarball], {
    cwd: repoRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (install.error || install.status !== 0) {
    throw install.error ?? new Error(install.stderr || install.stdout || 'pnpm install failed');
  }

  const manifestVersion = installedManifest().version;
  if (typeof manifestVersion !== 'string') {
    throw new Error('Installed artifact package.json has no string version.');
  }

  version = manifestVersion;

  binDir = join(prefix, 'node_modules', '.bin');
  runEnv = { ...process.env, PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}` };
}, 600_000);

afterAll(async () => {
  packagingWorkspace?.dispose();
  if (prefix) {
    if (process.platform === 'win32') {
      // Give Windows a moment to release executable/file handles after the child exits.
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    rmSync(prefix, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  // This removes a complete independently installed workspace, not just the tiny smoke prefix.
}, 60_000);

interface Run {
  code: number;
  stdout: string;
}
/** Invoke the installed `nevo-specflow` shim from the isolated prefix's .bin/PATH. */
function nevoSpec(args: string[], input?: string, cwd = prefix): Run {
  const result = crossSpawnSync('nevo-specflow', args, {
    cwd,
    env: runEnv,
    encoding: 'utf8',
    input,
    windowsHide: true,
  });

  return {
    code: result.status ?? 1,
    stdout: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Could not allocate a test port.');
  }

  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );

  return address.port;
}

function installedManifest(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(prefix, 'node_modules', '@nevo', 'specflow', 'package.json'), 'utf8'),
  ) as Record<string, unknown>;
}

describe('packaged @nevo/specflow — isolated tarball install', () => {
  it('delivers one authenticated hook through the installed standalone helper', async () => {
    const token = 'Bearer ' + randomBytes(32).toString('base64url');
    let accepted = 0;
    const server = createHttpServer((request, response) => {
      if (
        request.method !== 'POST' ||
        request.url !== '/hooks/pre-tool-use' ||
        request.headers.authorization !== token
      ) {
        response.writeHead(403).end();

        return;
      }

      request.resume();
      request.once('end', () => {
        accepted++;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ decision: 'allow' }));
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Controlled hook listener unavailable.');
      }

      const configurationPath = join(prefix, 'controlled-hook.json');
      writeFileSync(
        configurationPath,
        JSON.stringify({ baseUrl: 'http://127.0.0.1:' + address.port, token }),
        { mode: 0o600 },
      );
      const helper = join(
        prefix,
        'node_modules',
        '@nevo',
        'specflow',
        'dist',
        'antigravity-hook.js',
      );
      const child = spawn(process.execPath, [helper, 'pre-tool-use'], {
        cwd: prefix,
        env: { NEVO_ANTIGRAVITY_HOOK_CONFIG: configurationPath },
        windowsHide: true,
        signal: AbortSignal.timeout(10000),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '';
      let errors = '';
      child.stdout.setEncoding('utf8').on('data', (piece: string) => {
        output += piece;
      });
      child.stderr.setEncoding('utf8').on('data', (piece: string) => {
        errors += piece;
      });
      child.stdin.end(JSON.stringify({ fixture: 'controlled hook input' }));
      await once(child, 'close');
      expect(child.exitCode).toBe(0);
      expect(errors).toBe('');
      expect(JSON.parse(output)).toEqual({ decision: 'allow' });
      expect(accepted).toBe(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('runs the installed native hook helper and denies missing private configuration', () => {
    const helper = join(prefix, 'node_modules', '@nevo', 'specflow', 'dist', 'antigravity-hook.js');
    const output = execFileSync(process.execPath, [helper, 'pre-tool-use'], {
      cwd: prefix,
      env: {},
      input: '{}',
      encoding: 'utf8',
      timeout: 10000,
    });
    expect(JSON.parse(output)).toEqual({ decision: 'deny' });
  });

  it.for(['physical', 'short-name'] as const)(
    'runs confined discovery through the installed helper without workspace dependencies (%s)',
    (pathKind, { skip }) => {
      if (pathKind === 'short-name' && process.platform !== 'win32') {
        skip('NTFS short names are Windows-specific.');

        return;
      }

      const workspace = join(prefix, 'controlled-discovery');
      mkdirSync(join(workspace, 'nested'), { recursive: true });
      writeFileSync(join(workspace, 'nested', 'code.txt'), 'controlled needle');
      const helper = join(
        prefix,
        'node_modules',
        '@nevo',
        'specflow',
        'dist',
        'antigravity-hook.js',
      );
      let suppliedPath = workspace;
      if (pathKind === 'short-name') {
        const binding = join(
          prefix,
          'node_modules',
          '@nevo',
          'specflow',
          'dist',
          'native',
          'koffi',
          'index.cjs',
        );
        suppliedPath = execFileSync(
          process.execPath,
          [
            '-e',
            `
        const koffi = require(process.argv[1]);
        const kernel = koffi.load(require('node:path').join(process.env.SystemRoot, 'System32', 'kernel32.dll'));
        const shortPath = kernel.func('uint32_t __stdcall GetShortPathNameW(const char16_t *, _Out_ void *, uint32_t)');
        const buffer = Buffer.alloc(65536);
        const length = shortPath(process.argv[2], buffer, 32768);
        if (!length || length >= 32768) throw Error('Controlled NTFS short path unavailable.');
        process.stdout.write(buffer.subarray(0, length * 2).toString('utf16le'));
      `,
            binding,
            workspace,
          ],
          { encoding: 'utf8', cwd: prefix },
        );
        if (!suppliedPath.includes('~')) {
          skip('This volume does not provide an 8.3 alias for the controlled directory.');

          return;
        }
      }

      const output = execFileSync(process.execPath, [helper, 'workspace-discovery'], {
        cwd: prefix,
        env: { SystemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT },
        input: JSON.stringify({
          // Unlike the JS implementation, native realpath expands NTFS 8.3
          // ancestors such as the GitHub runner's RUNNER~1 temp directory.
          workspace: realpathSync.native(suppliedPath),
          tool: 'search_text',
          request: {
            path: '.',
            query: 'needle',
            includes: [],
            excludes: [],
            maxDepth: 16,
            type: 'file',
            caseInsensitive: false,
            matchPerLine: true,
          },
        }),
        encoding: 'utf8',
        timeout: 10000,
      });
      const result = JSON.parse(output) as {
        status: string;
        matches: { path: string; text: string }[];
      };
      if (process.platform === 'win32' && process.arch === 'x64') {
        expect(result.status).toBe('complete');
        expect(result.matches).toMatchObject([
          { path: 'nested/code.txt', text: 'controlled needle' },
        ]);
      } else {
        expect(result.status).toBe('failed');
        expect(result.matches).toEqual([]);
      }
    },
  );

  it.runIf(process.platform === 'win32')(
    'loads the installed Windows Job Object binding without workspace dependencies',
    () => {
      const binding = join(
        prefix,
        'node_modules',
        '@nevo',
        'specflow',
        'dist',
        'native',
        'koffi',
        'index.cjs',
      );
      const script = `
      const koffi = require(${JSON.stringify(binding)});
      const kernel = koffi.load(require('node:path').join(process.env.SystemRoot, 'System32', 'kernel32.dll'));
      const create = kernel.func('void * __stdcall CreateJobObjectW(void *, const char16_t *)');
      const close = kernel.func('int __stdcall CloseHandle(void *)');
      const job = create(null, null);
      if (!job || !close(job)) process.exit(1);
    `;
      expect(
        execFileSync(process.execPath, ['-e', script], { cwd: prefix, encoding: 'utf8' }),
      ).toBe('');
    },
  );
  it('was packed with the repository-pinned pnpm', () => {
    const pnpm = crossSpawnSync('pnpm', ['--version'], {
      cwd: repoRoot,
      encoding: 'utf8',
      windowsHide: true,
    });
    expect(pnpm.error).toBeFalsy();
    expect(pnpm.status).toBe(0);
    const v = (pnpm.stdout ?? '').trim();
    expect(v).toBe(pinnedPnpm);
    expect(pinnedPnpm.startsWith('10.')).toBe(true);
  });

  it('installs a minimal manifest without dependency or workspace leakage', () => {
    const pj = installedManifest();
    expect(pj.name).toBe('@nevo/specflow');
    expect(pj.version).toBe(version);
    expect((pj.bin as Record<string, string>)['nevo-specflow']).toBe('./dist/bin.js');
    expect((pj.engines as Record<string, string>).node).toBe('>=24.20.0 <25');
    expect(pj.dependencies ?? {}).toEqual({});
    expect(pj.devDependencies ?? {}).toEqual({});
    expect(pj.scripts ?? {}).toEqual({});
    expect(JSON.stringify(pj)).not.toContain('workspace:');
  });

  // `tar` from cwd + basename so the archive name has no drive-letter colon
  // (GNU tar would otherwise read `D:\…` as a remote host).
  const tarArgs = (flags: string, ...rest: string[]): string =>
    execFileSync('tar', [flags, basename(tarball), ...rest], {
      cwd: dirname(tarball),
      encoding: 'utf8',
    });

  it('ships the CLI, the built SpecFlow UI and the default definitions, nothing outside the intended product surface', () => {
    const listing = tarArgs('-tzf').split(/\r?\n/).filter(Boolean).sort();
    expect(listing).toEqual(
      expect.arrayContaining([
        'package/LICENSE',
        'package/README.md',
        'package/THIRD_PARTY_NOTICES.txt',
        'package/dist/bin.js',
        'package/dist/session-worker.js',
        'package/dist/antigravity-hook.js',
        'package/dist/page-drawer.js',
        'package/dist/native/koffi/index.cjs',
        'package/dist/native/playwright-core/index.js',
        'package/dist/native/playwright-core/NOTICE',
        'package/dist/native/@koromix/koffi-win32-x64/win32_x64/koffi.node',
        'package/dist/native/@koromix/koffi-win32-arm64/win32_arm64/koffi.node',
        'package/dist/ui/index.html',
        'package/dist/definitions/document-type/overview.yaml',
        'package/dist/definitions/specification-archetype/templates/overview.md',
        'package/package.json',
      ]),
    );
    expect(listing.some((path) => /^package\/dist\/ui\/assets\/.*\.js$/u.test(path))).toBe(true);
    expect(listing.some((path) => /^package\/dist\/ui\/assets\/.*\.css$/u.test(path))).toBe(true);
    expect(
      listing.every(
        (path) =>
          path === 'package/LICENSE' ||
          path === 'package/README.md' ||
          path === 'package/THIRD_PARTY_NOTICES.txt' ||
          path === 'package/package.json' ||
          path === 'package/dist/bin.js' ||
          path === 'package/dist/session-worker.js' ||
          path === 'package/dist/antigravity-hook.js' ||
          path === 'package/dist/page-drawer.js' ||
          path.startsWith('package/dist/native/') ||
          path.startsWith('package/dist/ui/') ||
          path.startsWith('package/dist/definitions/'),
      ),
    ).toBe(true);
  });

  it('THIRD_PARTY_NOTICES.txt carries licenses for third-party code embedded in the bundle', () => {
    const notices = tarArgs('-xzOf', 'package/THIRD_PARTY_NOTICES.txt');
    expect(notices).toContain(`commander ${declaredDependencyVersion('specflow', 'commander')}`);
    expect(notices).toMatch(/MIT License/i);
    expect(notices).toMatch(/Copyright \(c\) 2011 TJ Holowaychuk/);
    expect(notices).toContain(`yaml ${declaredDependencyVersion('specflow', 'yaml')} (ISC)`);
    expect(notices).toMatch(/Copyright Eemeli Aro <eemeli@gmail\.com>/);
    expect(notices).toContain(
      `fastify ${declaredDependencyVersion('specflow-runtime', 'fastify')}`,
    );
    expect(notices).toContain(
      `openid-client ${declaredDependencyVersion('specflow-runtime', 'openid-client')}`,
    );
    expect(notices).toContain(
      `@fastify/rate-limit ${declaredDependencyVersion('specflow-runtime', '@fastify/rate-limit')}`,
    );
    expect(notices).toContain(
      `@clack/prompts ${declaredDependencyVersion('specflow', '@clack/prompts')}`,
    );
    expect(notices).toMatch(/@clack\/core \d+\.\d+\.\d+(?:-[\da-z.-]+)?/iu);
    expect(notices).toContain(`react ${declaredDependencyVersion('specflow-ui', 'react')}`);
    expect(notices).toContain(`react-dom ${declaredDependencyVersion('specflow-ui', 'react-dom')}`);
    expect(notices).toContain(
      `@tanstack/react-router ${declaredDependencyVersion('specflow-ui', '@tanstack/react-router')}`,
    );
    expect(notices).toContain(
      `playwright-core ${declaredDependencyVersion('specflow-runtime', 'playwright-core')}`,
    );
    // esbuild is build-only — its code is not in the bundle, so it is not listed.
    expect(notices).not.toMatch(/esbuild/i);
  });

  it('A. nevo-specflow --help — exit 0, names the CLI and the start command (via the shim)', () => {
    const r = nevoSpec(['--help']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('nevo-specflow');
    expect(r.stdout).toContain('init');
    expect(r.stdout).toContain('start');
  });

  it('B. --version equals the packed package version via the installed shim', () => {
    const r = nevoSpec(['--version']);
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe(version);
  });

  it('C. nevo-specflow init --help — exposes project bootstrap (via the shim)', () => {
    const r = nevoSpec(['init', '--help']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Initialize Nevo SpecFlow configuration/i);
  });

  it('D. start --help exposes the local product server via the installed shim', () => {
    const r = nevoSpec(['start', '--help']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/SpecFlow local server/i);
  });

  it('D2. the installed docs command: --help and one get without Runtime or project config', () => {
    const help = nevoSpec(['docs', '--help']);
    expect(help.code).toBe(0);
    expect(help.stdout).toMatch(/search/);

    mkdirSync(join(prefix, 'docs'), { recursive: true });
    writeFileSync(
      join(prefix, 'docs', 'guide.md'),
      '---\nid: smoke.guide\ntype: hub\ntitle: Smoke guide\nstatus: current\n---\n\n# Smoke guide\n',
    );
    try {
      const get = nevoSpec(['docs', 'get', 'smoke.guide']);
      expect(get).toEqual({
        code: 0,
        stdout: 'smoke.guide — "Smoke guide" [current]  docs/guide.md\n',
      });
    } finally {
      rmSync(join(prefix, 'docs'), { recursive: true, force: true });
    }
  });

  it('E. generates a password hash through the installed auth utility', () => {
    const r = nevoSpec(
      ['auth', 'hash-password', '--password-stdin'],
      'correct horse battery staple\n',
    );
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toMatch(/^\$scrypt\$16384\$8\$5\$/u);
  });

  it('F. starts the packaged Runtime, serves HTTP, and shuts down cleanly', async () => {
    const port = await freePort();
    mkdirSync(join(prefix, '.nevo'), { recursive: true });
    writeFileSync(
      join(prefix, '.nevo/config.yaml'),
      [
        'runtime:',
        '  server:',
        '    host: 127.0.0.1',
        `    port: ${port}`,
        '    tls:',
        '      enabled: false',
        '  authentication:',
        '    mode: none',
        '    providers:',
        '      password:',
        '        enabled: false',
        '      oidc:',
        '        instances: {}',
        'sessions:',
        '  enabled: true',
        '  providers:',
        '    mock:',
        '      allowed: true',
        '',
      ].join('\n'),
      'utf8',
    );

    // New product starts require explicit Project Home designation.
    // The packaged bootstrap exercises the same offline Engine as Runtime.
    writeFileSync(join(prefix, '.gitignore'), '.nevo/local/\n', 'utf8');
    const bootstrap = nevoSpec(['project', 'bootstrap']);
    expect(bootstrap.code, bootstrap.stdout).toBe(0);

    const installedBin = join(prefix, 'node_modules', '@nevo', 'specflow', 'dist', 'bin.js');
    // Product smoke exercises the default Engine-backed mode, not explicit demo.
    const child =
      process.platform === 'win32'
        ? spawn(process.execPath, [installedBin, 'start'], {
            cwd: prefix,
            env: runEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
          })
        : crossSpawn('nevo-specflow', ['start'], {
            cwd: prefix,
            env: runEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
          });
    const childStdout = child.stdout;
    const childStderr = child.stderr;
    if (!childStdout || !childStderr) {
      throw new Error('Runtime smoke requires piped stdout and stderr.');
    }

    childStdout.setEncoding('utf8');
    childStderr.setEncoding('utf8');

    let stdout = '';
    let stderr = '';
    childStdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    childStderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`Packaged Runtime did not start. stdout=${stdout} stderr=${stderr}`));
        }, 10_000);

        const onData = () => {
          if (stdout.includes(`SpecFlow available at http://127.0.0.1:${port}`)) {
            clearTimeout(timeout);
            childStdout.off('data', onData);
            resolve();
          }
        };

        childStdout.on('data', onData);
        child.once('exit', (code, signal) => {
          clearTimeout(timeout);
          reject(
            new Error(
              `Runtime exited before startup: code=${String(code)} signal=${String(signal)} stderr=${stderr}`,
            ),
          );
        });
      });

      const root = await fetch(`http://127.0.0.1:${port}/`);
      expect(root.status).toBe(200);
      expect(root.headers.get('content-type')).toMatch(/text\/html/u);
      expect(await root.text()).toContain('<div id="root"></div>');

      const clientRoute = await fetch(`http://127.0.0.1:${port}/login`);
      expect(clientRoute.status).toBe(200);
      expect(await clientRoute.text()).toContain('<div id="root"></div>');

      const response = await fetch(`http://127.0.0.1:${port}/api/auth/session`);
      const specs = await fetch(`http://127.0.0.1:${port}/api/specs/overview?collection=current`);
      expect(specs.status).toBe(200);
      expect(specs.headers.get('cache-control')).toBe('no-store');
      const overview = (await specs.json()) as {
        readonly revision: string;
        readonly collection: string;
        readonly items: unknown[];
      };
      expect(overview.revision).toMatch(/^[a-f0-9]{64}$/u);
      expect(overview.collection).toBe('current');
      expect(overview.items).toEqual([]);
      expect(response.status).toBe(200);
      const createdSession = await fetch(`http://127.0.0.1:${port}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          providerId: 'mock',
          mode: 'read-only',
        }),
      });
      expect(createdSession.status, await createdSession.clone().text()).toBe(201);
      const { sessionId } = (await createdSession.json()) as { sessionId: string };
      const startTurn = await fetch(`http://127.0.0.1:${port}/api/sessions/${sessionId}/turns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          message: 'Installed SQLite worker',
        }),
      });
      expect(startTurn.status).toBe(202);
      // The Turn runs in the installed SQLite worker: a loaded Windows runner needs more than the
      // 1 s waitFor default to persist its outcome.
      await vi.waitFor(
        async () => {
          const snapshot = (await (
            await fetch(`http://127.0.0.1:${port}/api/sessions/${sessionId}`)
          ).json()) as { entries: { kind: string }[] };
          expect(snapshot.entries.at(-1)?.kind).toBe('outcome');
        },
        { timeout: 10_000, interval: 100 },
      );
      await expect(response.json()).resolves.toEqual({
        authenticationRequired: false,
        authenticated: false,
        // Without required authentication the session names the OS user the Runtime runs as (this
        // process's user: it spawned the Runtime), the actor id the offline CLI records.
        localActorId: `local:${userInfo().username}`,
        loginMethods: { password: { enabled: false }, oidc: [] },
      });

      child.kill('SIGTERM');
      const [code, signal] = (await once(child, 'exit')) as [number | null, NodeJS.Signals | null];
      if (process.platform === 'win32') {
        // Node cannot deliver POSIX-style SIGTERM to a child process on Windows;
        // child.kill() terminates it and reports the signal instead.
        expect(signal).toBe('SIGTERM');
        expect(code).toBeNull();
      } else {
        expect(signal).toBeNull();
        expect(code).toBe(0);
      }
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
      }
    }
  }, 30_000);

  it('G. installed CLI shares home across linked worktrees', async () => {
    // Two genuine installed CLI processes, no Runtime listener. Different
    // checked-out project configs must not select different operational policy.
    const home = realpathSync(prefix);
    execFileSync('git', ['add', '.gitignore', '.nevo/config.yaml'], { cwd: home });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=SpecFlow Test',
        '-c',
        'user.email=specflow@example.invalid',
        'commit',
        '-qm',
        'packaged bootstrap',
      ],
      { cwd: home },
    );
    const linked = realpathSync(mkdtempSync(join(tmpdir(), 'specflow-installed-linked-Ż ')));
    const clone = realpathSync(mkdtempSync(join(tmpdir(), 'specflow-independent-clone-Ż ')));
    try {
      execFileSync('git', ['worktree', 'add', '-q', '-b', 'packaged-linked', linked], {
        cwd: home,
      });
      const context = await resolveProjectHome({ cwd: home });
      const linkedRoot = (await resolveProjectHome({ cwd: linked })).workspace.root;
      const registration = await provisionLinkedWorkspaceIdentity(
        context,
        linkedRoot,
        randomUUID(),
        true,
      );
      await updateWorkspaceRegistry(context, (current) => addWorkspace(current, registration));
      writeFileSync(join(linked, '.nevo/config.yaml'), 'runtime:\n  server:\n    port: 9999\n');

      const primaryResult = nevoSpec(['project', 'inspect', '--json'], undefined, home);
      const linkedResult = nevoSpec(['project', 'inspect', '--json'], undefined, linked);
      expect(primaryResult.code, primaryResult.stdout).toBe(0);
      expect(linkedResult.code, linkedResult.stdout).toBe(0);
      const primary = JSON.parse(primaryResult.stdout) as Record<string, string>;
      const secondary = JSON.parse(linkedResult.stdout) as Record<string, string>;
      expect(secondary.projectId).toBe(primary.projectId);
      // Windows can expose the same physical root as long and 8.3 paths.
      // The invariant is consistent Project Home identity between CLI processes.
      expect(secondary.homeRoot).toBe(primary.homeRoot);
      expect(secondary.stateRoot).toBe(primary.stateRoot);
      expect(secondary.projectConfigPath).toBe(primary.projectConfigPath);
      expect(secondary.workspaceId).toBe(registration.workspaceId);
      expect(secondary.workspaceId).not.toBe(primary.workspaceId);
      expect(readFileSync(secondary.projectConfigPath!, 'utf8')).not.toContain('9999');

      const original = readFileSync(workspaceRegistryPath(context), 'utf8');
      // A foreign clone of the same Git repository is not a registered workspace.
      execFileSync('git', ['clone', '-q', home, clone], { cwd: home });
      const independent = nevoSpec(['project', 'inspect', '--json'], undefined, clone);
      expect(independent.code).not.toBe(0);
      const badOverride = nevoSpec(
        ['project', 'inspect', '--json', '--project-root', clone],
        undefined,
        linked,
      );
      expect(badOverride.code).not.toBe(0);
      expect(readFileSync(workspaceRegistryPath(context), 'utf8')).toBe(original);

      const markerPath = join(home, '.nevo/local/state/project-home.json');
      const marker = readFileSync(markerPath, 'utf8');
      try {
        writeFileSync(markerPath, '{broken');
        const failure = nevoSpec(['project', 'inspect', '--json'], undefined, linked);
        expect(failure.code).not.toBe(0);
      } finally {
        writeFileSync(markerPath, marker);
      }

      const registryPath = workspaceRegistryPath(context);
      try {
        writeFileSync(registryPath, '{broken');
        const failure = nevoSpec(['project', 'inspect', '--json'], undefined, linked);
        expect(failure.code).not.toBe(0);
      } finally {
        writeFileSync(registryPath, original);
      }

      expect((await readWorkspaceRegistry(context)).revision).toBe(1);
    } finally {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', linked], { cwd: home });
      } catch {
        // Always clear temporary paths, including after a failed Git assertion.
      }

      rmSync(linked, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      rmSync(clone, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 50_000);

  it('G2. the installed CLI finds the packaged default definitions (definitions install --dry-run)', () => {
    // The seed folder ships next to the bundle (dist/definitions) and is found from the bundle at run time.
    const home = realpathSync(prefix);
    const result = nevoSpec(['definitions', 'install', '--dry-run', '--json'], undefined, home);
    expect(result.code, result.stdout).toBe(0);
    const printed = JSON.parse(
      result.stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? '{}',
    ) as {
      dryRun: boolean;
      outcome: { status: string; plan: { items: { action: string; path: string }[] } };
    };
    expect(printed.dryRun).toBe(true);
    expect(printed.outcome.status).toBe('planned');
    const created = printed.outcome.plan.items.filter((item) => item.action === 'create');
    expect(created).toHaveLength(24);
    expect(created.map((item) => item.path)).toContain(
      'specification-archetype/templates/overview.md',
    );
    // A dry run leaves the project untouched.
    expect(existsSync(join(home, '.nevo', 'definitions'))).toBe(false);
  }, 50_000);

  it('G3. the installed CLI exposes specs documents: help, a usage error and a JSON refusal', () => {
    const home = realpathSync(prefix);
    const help = nevoSpec(['specs', 'documents', '--help'], undefined, home);
    expect(help.code, help.stdout).toBe(0);
    for (const name of ['list', 'add', 'save', 'flush', 'recover', 'validate']) {
      expect(help.stdout).toContain(name);
    }

    // Usage error: exit 2.
    expect(nevoSpec(['specs', 'documents', 'add'], undefined, home).code).toBe(2);
    // A domain refusal: exit 1, one JSON error object on stdout.
    const refused = nevoSpec(
      ['specs', 'documents', 'status', randomUUID(), '--json'],
      undefined,
      home,
    );
    expect(refused.code, refused.stdout).toBe(1);
    const line = refused.stdout.split(/\r?\n/u).find((entry) => entry.startsWith('{')) ?? '{}';
    expect((JSON.parse(line) as { error: { code: string } }).error.code).toBe(
      'DOCUMENT_OPERATION_NOT_FOUND',
    );
  }, 50_000);

  it('G4. the installed CLI exposes commit: help, a usage error and a JSON refusal', () => {
    const home = realpathSync(prefix);
    const help = nevoSpec(['commit', '--help'], undefined, home);
    expect(help.code, help.stdout).toBe(0);
    for (const name of ['--scope', '--spec', '--path', '--ledger-revision', 'status']) {
      expect(help.stdout).toContain(name);
    }

    // Usage error: exit 2.
    expect(nevoSpec(['commit'], undefined, home).code).toBe(2);
    // A domain refusal: exit 1, one JSON error object on stdout.
    const refused = nevoSpec(['commit', '--scope', 'definitions', '--json'], undefined, home);
    expect(refused.code, refused.stdout).toBe(1);
    const line = refused.stdout.split(/\r?\n/u).find((entry) => entry.startsWith('{')) ?? '{}';
    expect((JSON.parse(line) as { error: { code: string } }).error.code).toBe(
      'MANUAL_COMMIT_UNAVAILABLE',
    );
  }, 50_000);

  it('H. two independent installed CLI processes cannot bootstrap competing Project Homes', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'specflow-bootstrap-race-Ż ')));
    try {
      execFileSync('git', ['init', '-q'], { cwd: root });
      mkdirSync(join(root, '.nevo'), { recursive: true });
      writeFileSync(join(root, '.gitignore'), '.nevo/local/\n', 'utf8');
      writeFileSync(join(root, '.nevo/config.yaml'), 'runtime: {}\n', 'utf8');

      const runBootstrap = (): Promise<{ code: number; output: string }> =>
        new Promise((resolve, reject) => {
          const child = crossSpawn('nevo-specflow', ['project', 'bootstrap'], {
            cwd: root,
            env: runEnv,
            windowsHide: true,
          });
          let output = '';
          child.stdout?.on('data', (chunk: Buffer) => {
            output += chunk.toString('utf8');
          });
          child.stderr?.on('data', (chunk: Buffer) => {
            output += chunk.toString('utf8');
          });
          child.once('error', reject);
          child.once('close', (code) => resolve({ code: code ?? 1, output }));
        });

      const results = await Promise.all([runBootstrap(), runBootstrap()]);
      expect(
        results.filter((result) => result.code === 0),
        JSON.stringify(results),
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.code !== 0),
        JSON.stringify(results),
      ).toHaveLength(1);

      const inspection = nevoSpec(['project', 'inspect', '--json'], undefined, root);
      expect(inspection.code, inspection.stdout).toBe(0);
      const info = JSON.parse(inspection.stdout) as { projectId: string; workspaceId: string };
      const markerPath = join(root, '.nevo/local/state/project-home.json');
      const registryPath = join(root, '.nevo/local/state/workspaces.json');
      const originalMarker = readFileSync(markerPath, 'utf8');
      const originalRegistry = readFileSync(registryPath, 'utf8');
      const marker = JSON.parse(originalMarker) as {
        projectId: string;
        primaryWorkspaceId: string;
        registryBootstrap: string;
      };
      const registry = JSON.parse(originalRegistry) as {
        projectId: string;
        primaryWorkspaceId: string;
        revision: number;
        workspaces: unknown[];
      };
      expect(marker.registryBootstrap).toBe('claimed');
      expect(marker.projectId).toBe(info.projectId);
      expect(registry.projectId).toBe(info.projectId);
      expect(marker.primaryWorkspaceId).toBe(info.workspaceId);
      expect(registry.primaryWorkspaceId).toBe(info.workspaceId);
      expect(registry.revision).toBe(0);
      expect(registry.workspaces).toHaveLength(1);

      const repeat = nevoSpec(['project', 'bootstrap'], undefined, root);
      expect(repeat.code).not.toBe(0);
      expect(readFileSync(markerPath, 'utf8')).toBe(originalMarker);
      expect(readFileSync(registryPath, 'utf8')).toBe(originalRegistry);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 50_000);

  it('an unknown command still exits non-zero after install', () => {
    expect(nevoSpec(['definitely-not-a-command']).code).not.toBe(0);
  });

  it('the isolated prefix holds only @nevo/* — no repo packages leaked in', () => {
    const mods = readdirSync(join(prefix, 'node_modules')).filter((m) => !m.startsWith('.'));
    expect(mods).toEqual(['@nevo']);
  });
});
