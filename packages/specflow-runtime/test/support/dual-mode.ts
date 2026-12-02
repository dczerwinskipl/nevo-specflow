// The dual-mode suite harness (backend.md section 7, D11): one HTTP suite run against three Runtimes --
// a project with Git enabled, a project with Git disabled (the oracle) and a demo. Each Runtime has the
// same two empty Specifications (an overview only), the same users and the same grants, so a scenario
// is written once, mode-neutral, and its observations are compared with the oracle's.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  bootstrapProjectHome,
  serializeSpecificationManifest,
} from '@nevo/specflow-engine/testing';
import type { FastifyInstance } from 'fastify';

import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

export const MODES = ['project-git', 'project-no-git', 'demo'] as const;
export type Mode = (typeof MODES)[number];

/** The oracle every other mode is compared with (D11). */
export const ORACLE: Mode = 'project-no-git';

/** What a scenario may do as one of the users of the Runtime. */
export type Caller = 'writer' | 'viewer' | 'scoped' | 'nobody' | 'anonymous';

export interface Call {
  readonly status: number;
  readonly headers: Record<string, string | string[] | number | undefined>;
  readonly body: unknown;
}

export interface DualRuntime {
  readonly mode: Mode;
  /** Two Specifications of the Runtime: the one a scenario writes, and another one. */
  readonly specId: string;
  readonly otherSpecId: string;
  call(
    caller: Caller,
    method: 'GET' | 'PUT' | 'POST',
    url: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Call>;
  /** A request whose body is sent as is (an oversized or malformed one). */
  raw(
    caller: Caller,
    method: 'PUT' | 'POST',
    url: string,
    payload: string,
    headers?: Record<string, string>,
  ): Promise<Call>;
  close(): Promise<void>;
}

const roots: string[] = [];

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

const COMMITTER = ['-c', 'user.name=SpecFlow Test', '-c', 'user.email=specflow@example.invalid'];

async function emptySpecification(root: string, slug: string): Promise<string> {
  const specId = randomUUID();
  const dir = join(root, 'specs', 'active', slug);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'specification.yaml'),
    serializeSpecificationManifest({
      specId,
      slug,
      title: 'Spec ' + slug,
      archetype: {
        id: 'minimal',
        version: 1,
        requirements: [{ documentType: 'overview', minCount: 1 }],
      },
      documents: [{ id: 'overview', path: 'overview.md', type: 'overview' }],
      folders: [],
      status: 'draft',
      location: 'active',
      priority: 10,
      created: '2026-10-27',
    }),
  );
  await writeFile(join(dir, 'overview.md'), '# ' + slug + '\n');

  return specId;
}

interface ProjectTemplate {
  readonly root: string;
  readonly specIds: [string, string];
}

const templates = new Map<string, Promise<ProjectTemplate>>();

async function createTemplate(gitEnabled: boolean): Promise<ProjectTemplate> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-dual-template-')));
  roots.push(root);
  git(root, 'init', '-q');
  git(root, 'config', '--local', 'core.autocrlf', 'false');
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    `runtime: {}\ngit:\n  enabled: ${gitEnabled}\n`,
  );
  git(root, 'add', '.gitignore', '.nevo/config.yaml');
  git(root, ...COMMITTER, 'commit', '-qm', 'initial');
  git(root, 'checkout', '-q', '-b', 'feature/work');
  // Automatic commit is off by default; the commit queue is part of what Git-enabled answers.
  await mkdir(join(root, '.nevo', 'local'), { recursive: true });
  await writeFile(
    join(root, '.nevo', 'local', 'config.yaml'),
    ['git:', '  commits:', '    auto:', '      documents: true', ''].join('\n'),
  );
  const specIds: [string, string] = [
    await emptySpecification(root, 'one'),
    await emptySpecification(root, 'two'),
  ];
  git(root, 'add', 'specs');
  git(root, ...COMMITTER, 'commit', '-qm', 'specifications');

  return { root, specIds };
}

async function projectEngine(gitEnabled: boolean) {
  let template = templates.get(String(gitEnabled));
  if (!template) {
    template = createTemplate(gitEnabled);
    templates.set(String(gitEnabled), template);
  }

  const seed = await template;
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-dual-')));
  roots.push(root);
  await cp(seed.root, root, { recursive: true });

  return { engine: await bootstrapProjectHome(root), specIds: seed.specIds, root };
}

/** The demo Specifications a scenario writes: seeded ones that hold an overview only or little else. */
const DEMO_SPECS = ['localization', 'cross-module'] as const;

/**
 * Starts one Runtime. Users: `writer` (developer everywhere), `viewer` (viewer everywhere), `scoped`
 * (developer of a Specification that is not this one) and `nobody` (no grant). `anonymous` sends no
 * session.
 */
export async function startRuntime(mode: Mode): Promise<DualRuntime> {
  const store = new InMemoryAuthenticationStore();
  const config = passwordConfig();
  const project = mode === 'demo' ? undefined : await projectEngine(mode === 'project-git');
  const specIds: [string, string] = project?.specIds ?? [DEMO_SPECS[0], DEMO_SPECS[1]];
  const users = {
    ...config.authentication.users,
    writer: { name: 'writer' },
    viewer: { name: 'viewer' },
    scoped: { name: 'scoped' },
    nobody: { name: 'nobody' },
  };
  const app: FastifyInstance = await createRuntimeApp(
    {
      ...config,
      authentication: { ...config.authentication, users },
      authorization: {
        assignments: [
          { userId: 'writer', role: 'developer', scope: {} },
          { userId: 'viewer', role: 'viewer', scope: {} },
          { userId: 'scoped', role: 'developer', scope: { specId: specIds[1] } },
        ],
      },
    },
    mode === 'demo'
      ? { auth: { store }, dataMode: 'demo' }
      : { auth: { store }, specs: { engine: project!.engine } },
  );

  const cookies = new Map<Caller, string>();
  const headersOf = (caller: Caller): Record<string, string> => {
    if (caller === 'anonymous') {
      return {};
    }

    let cookie = cookies.get(caller);
    if (!cookie) {
      const session = store.createSession({
        userId: caller,
        authenticatedWith: { kind: 'password' },
      });
      cookie = authCookieNames(config.server.port).session + '=' + session;
      cookies.set(caller, cookie);
    }

    return { cookie };
  };

  const send = async (
    caller: Caller,
    method: 'GET' | 'PUT' | 'POST',
    url: string,
    payload: string | undefined,
    headers: Record<string, string>,
  ): Promise<Call> => {
    const response = await app.inject({
      method,
      url,
      headers: {
        ...headersOf(caller),
        ...headers,
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(payload === undefined ? {} : { payload }),
    });
    const text = response.body;

    return {
      status: response.statusCode,
      headers: response.headers,
      body: text === '' ? undefined : (JSON.parse(text) as unknown),
    };
  };

  return {
    mode,
    specId: specIds[0],
    otherSpecId: specIds[1],
    call: (caller, method, url, body, headers = {}) =>
      send(caller, method, url, body === undefined ? undefined : JSON.stringify(body), headers),
    raw: (caller, method, url, payload, headers = {}) =>
      send(caller, method, url, payload, headers),
    async close() {
      await app.close();
    },
  };
}

/** Removes every checkout the harness created; call once after the suite. */
export async function removeRoots(): Promise<void> {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })),
  );
  templates.clear();
}
