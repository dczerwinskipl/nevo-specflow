import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Setting, Settings } from '@nevo/specflow-contracts/settings';
import { readProjectDefinitions } from '@nevo/specflow-engine';
import cookie from '@fastify/cookie';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  loadRuntimeConfig,
  readConfigurationDocuments,
  type LoadedRuntimeConfig,
} from '../../src/config/index';
import { createAuthFeature } from '../../src/features/auth';
import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import {
  createSettingsFeature,
  readProjectGit,
  SettingsCapabilities,
} from '../../src/features/settings';
import { createRuntimeApp } from '../../src/server/app';
import { registerRuntimeErrorHandler } from '../../src/server/error-handler';
import { specFlowRoleCapabilities } from '../../src/server/roles';
import { routeTestApp } from '../support/route-app';
import { PASSWORD_HASH } from '../auth/support/config';

const PROJECT = `
runtime:
  server:
    host: 127.0.0.1
    port: 4318
    publicOrigin: http://owner:origin-secret@specflow.example.test
    tls: { enabled: false }
  authentication:
    mode: required
    users:
      ada: { name: Ada }
      bob: { name: Bob }
      eve: { name: Eve }
      kim: { name: Kim }
    providers:
      password: { enabled: true }
      oidc:
        instances:
          company:
            name: Company
            enabled: true
            issuer: https://issuer.example.test
            clientId: specflow
            allowedEmails: { ada@example.test: ada }
  authorization:
    assignments:
      - { userId: ada, role: admin }
      - { userId: bob, role: developer }
      - { userId: eve, role: admin, scope: { specId: S1 } }
      - { userId: kim, role: admin, scope: { projectId: P1 } }
sessions:
  enabled: false
  providers:
    claude: { allowed: true, defaultModeId: plan }
    codex: { enabled: true }
git:
  enabled: true
  commits: { protectedBranches: [main] }
docs:
  search: { semantic: true }
ai:
  embeddings:
    baseUrl: https://embeddings.example.test/v1
    model: project-model
    apiKeyEnv: PROJECT_KEY
  future:
    token: future-secret
`;

const LOCAL = `
runtime:
  server:
    port: 5000
    publicOrigin: http://localhost:5000
  authentication:
    providers:
      password:
        accounts:
          ada-login: { userId: ada, passwordHash: '${PASSWORD_HASH}' }
      oidc:
        instances:
          company: { clientSecret: client-secret-value }
sessions:
  providers:
    codex: { enabled: false }
git:
  worktrees: { baseRef: main }
ai:
  embeddings:
    baseUrl: http://127.0.0.1:8080/v1
`;

const SECRETS = [
  PASSWORD_HASH,
  'client-secret-value',
  'future-secret',
  'origin-secret',
  'definition-secret',
  'environment-secret',
];

const WORKFLOW = `
kind: workflow
schemaVersion: 1
id: small
version: 1
title: Small
description: See https://me:definition-secret@example.test/flow
subject: specification
entryStep: write
steps:
  - id: write
    kind: work
    title: Write
    purpose: Written.
    executors: [agent, human]
    archetype: writer
    transitions:
      - { id: done, label: Done, to: { step: accept }, continuation: auto }
  - id: accept
    kind: work
    title: Accept
    purpose: Accepted.
    executors: [human]
    transitions:
      - { id: accepted, label: Accepted, to: { terminal: completed }, continuation: auto }
`;

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'specflow-settings-'));
  await write('.nevo/config.yaml', PROJECT);
  await write('.nevo/local/config.yaml', LOCAL);
  await write('.nevo/definitions/workflow/small.yaml', WORKFLOW);
  await write('AGENTS.md', 'Read this.');
  await write('docs/docs.yaml', 'proposals: [ideas]\n');
});

afterEach(() => rm(root, { recursive: true, force: true }));

async function write(path: string, text: string): Promise<void> {
  await mkdir(join(root, path, '..'), { recursive: true });
  await writeFile(join(root, path), text, 'utf8');
}

/** The paths the Engine reads the settings from; it needs no Git and no state for them. */
function projectHome() {
  return {
    context: {
      project: {
        projectId: 'P1',
        homeRoot: root,
        gitCommonDir: join(root, '.git'),
        gitInstanceId: 'G1',
        stateRoot: join(root, '.nevo/local/state'),
        projectConfigPath: join(root, '.nevo/config.yaml'),
        localConfigPath: join(root, '.nevo/local/config.yaml'),
      },
      workspace: { root, gitCommonDir: join(root, '.git') },
    },
  };
}

const configPaths = () => ({
  projectConfigPath: join(root, '.nevo/config.yaml'),
  localConfigPath: join(root, '.nevo/local/config.yaml'),
});

const readDocuments = () => readConfigurationDocuments(configPaths());

/** The Settings routes behind the real sign-in and roles, over the files of the test. */
async function projectApp(loaded: LoadedRuntimeConfig, store: InMemoryAuthenticationStore) {
  const { config } = loaded;
  const home = projectHome();
  const settings = createSettingsFeature({
    source: {
      loaded,
      readDocuments,
      projectRoot: root,
      environment: { PROJECT_KEY: 'environment-secret', BLANK_KEY: ' ' },
      roles: specFlowRoleCapabilities(),
      git: () => readProjectGit(home.context),
      definitions: () => readProjectDefinitions(home),
    },
  });
  const app = routeTestApp();
  registerRuntimeErrorHandler(app);
  await app.register(cookie);
  await createAuthFeature({
    authentication: config.authentication,
    ...(config.authorization ? { authorization: config.authorization } : {}),
    authorizationResources: settings.authorizationResources,
    roles: { admin: [SettingsCapabilities.capabilities.View], developer: [], viewer: [] },
    ...(config.server.publicOrigin ? { publicOrigin: config.server.publicOrigin } : {}),
    serverPort: config.server.port,
    secureCookies: false,
    dependencies: { store },
  }).register(app);
  await settings.register?.(app);

  return app;
}

async function demoApp(loaded: LoadedRuntimeConfig, store: InMemoryAuthenticationStore) {
  return createRuntimeApp(loaded.config, {
    auth: { store },
    dataMode: 'demo',
    settings: { loaded, readDocuments, projectRoot: root },
  });
}

async function withApp(
  start: typeof projectApp,
  check: (running: Running) => Promise<void>,
): Promise<void> {
  const store = new InMemoryAuthenticationStore();
  const loaded = await loadRuntimeConfig(configPaths());
  const app = await start(loaded, store);
  const cookieName = authCookieNames(loaded.config.server.port).session;
  try {
    await check({
      read: (userId) => {
        const session =
          userId && store.createSession({ userId, authenticatedWith: { kind: 'password' } });

        return app.inject({
          method: 'GET',
          url: '/api/settings',
          ...(session ? { headers: { cookie: `${cookieName}=${session}` } } : {}),
        });
      },
    });
  } finally {
    await app.close();
  }
}

interface Running {
  /** The answer to a signed-in user, or to nobody. */
  readonly read: (userId?: string) => Promise<LightMyRequestResponse>;
}

async function settingsOf(running: Running): Promise<Settings> {
  const response = await running.read('ada');
  expect(response.statusCode, response.body).toBe(200);

  return response.json<Settings>();
}

const authentication = `
  authentication:
    mode: required
    users: { ada: { name: Ada } }
    providers: { password: { enabled: true }, oidc: {} }
  authorization:
    assignments: [{ userId: ada, role: admin }]
`;

const NO_SETTING = `
runtime:
  server: { host: 127.0.0.1, port: 4318, tls: { enabled: false } }${authentication}`;

const NO_LOCAL_SETTING = `
runtime:
  authentication:
    providers:
      password: { accounts: { ada-login: { userId: ada, passwordHash: '${PASSWORD_HASH}' } } }
`;

const EVERY_PROJECT_SETTING = `
runtime:
  server:
    host: 127.0.0.1
    port: 4318
    publicOrigin: http://localhost:4318
    tls: { enabled: false }
    rateLimit: { max: 10, timeWindowMs: 1000 }${authentication}
specs: { overview: { current: { sections: [in-progress] } } }
sessions:
  enabled: true
  maxConcurrentAgents: 5
  agentInstructions: docs/agents.md
  providers:
    claude: { enabled: true, defaultModeId: plan }
    codex: { enabled: true, defaultModeId: plan }
    antigravity: { enabled: true, defaultModeId: plan }
git:
  enabled: true
  integrationTargetBranch: main
  worktrees: { branchPattern: 'work/{key}', baseRef: main }
  commits: { protectedBranches: [main], allowedBranches: [work/*], auto: { documents: true } }
docs: { root: guides, search: { semantic: true } }
ai:
  embeddings:
    protocol: openai-compatible
    baseUrl: http://127.0.0.1:8080/v1
    model: small
    apiKeyEnv: PROJECT_KEY
    minSimilarity: 0.4
    dimensions: 64
    spaceId: small-1
    queryInstruction: Find
    batchSize: 2
    timeoutMs: 1000
  reranking:
    baseUrl: http://127.0.0.1:8081
    minScore: 0.5
    minQueryLength: 4
    apiKeyEnv: PROJECT_KEY
    timeoutMs: 1000
`;

const everyLocalSetting = () => `
runtime:
  server: { tls: { certFile: /tls/cert.pem, keyFile: /tls/key.pem } }
  authentication:
    providers:
      password: { accounts: { ada-login: { userId: ada, passwordHash: '${PASSWORD_HASH}' } } }
sessions:
  providers:
    claude: { executable: '${root}/claude', compatibility: { ignoreUnknownFrames: [extra] } }
    codex: { executable: '${root}/codex', logErrorOutput: true }
    antigravity: { executable: '${root}/agy', compatibility: { ignoreUnknownFrames: [extra] } }
git: { worktreesRoot: ../elsewhere }
`;

/** Every setting of an answer by its path. */
async function readAll(): Promise<Map<string, Setting<unknown>>> {
  const found = new Map<string, Setting<unknown>>();
  const visit = (value: unknown, path: readonly string[]): void => {
    if (typeof value !== 'object' || value === null) {
      return;
    }

    if ('source' in value && path.at(-1) !== 'problems') {
      found.set(path.join('.'), value as Setting<unknown>);

      return;
    }

    for (const [key, entry] of Object.entries(value)) {
      visit(entry, [...path, key]);
    }
  };

  await withApp(projectApp, async (running) => {
    visit(await settingsOf(running), []);
  });

  return found;
}

describe('GET /api/settings', () => {
  it('answers only an administrator of the whole server', async () => {
    await withApp(projectApp, async ({ read }) => {
      expect((await read()).statusCode).toBe(401);
      expect((await read('bob')).statusCode).toBe(403);
      // An administrator of one Specification or one project is not one of the server.
      expect((await read('eve')).statusCode).toBe(403);
      expect((await read('kim')).statusCode).toBe(403);
      const answer = await read('ada');
      expect(answer.statusCode, answer.body).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
    });
  });

  it('never returns a secret', async () => {
    await withApp(projectApp, async ({ read }) => {
      const { body } = await read('ada');
      for (const secret of SECRETS) {
        expect(body).not.toContain(secret);
      }

      const settings = JSON.parse(body) as Settings;
      expect(settings.users.yaml.local).toContain('passwordHash: <hidden>');
      expect(settings.signIn.yaml.local).toContain('clientSecret: <hidden>');
      expect(settings.signIn.oidc[0]?.clientSecretPresent).toBe(true);
      expect(settings.documentation.yaml.project).toContain('<hidden>: <hidden>');
      expect(settings.server.publicOrigin).toEqual({
        value: 'http://localhost:5000',
        source: 'local',
        projectValue: '<hidden>',
      });
    });
  });

  it('says where each value comes from', async () => {
    await withApp(projectApp, async (running) => {
      const { server, signIn, documentation, execution, agents, git, files } =
        await settingsOf(running);

      expect(files).toEqual({ project: '.nevo/config.yaml', local: '.nevo/local/config.yaml' });
      expect(server.host).toEqual({ value: '127.0.0.1', source: 'project' });
      expect(server.port).toEqual({ value: 5000, source: 'local', projectValue: 4318 });
      expect(server.rateLimitMax).toEqual({ value: 300, source: 'default' });
      expect(server.certFile).toEqual({ source: 'unset' });

      expect(signIn.mode).toEqual({ value: 'required', source: 'project' });
      expect(signIn.passwordEnabled).toEqual({ value: true, source: 'project' });

      // The host's endpoint drops the project's key variable, so none is in use.
      expect(documentation.embeddings.apiKey).toEqual({ variable: { source: 'unset' } });
      expect(documentation.embeddings.model).toEqual({ value: 'project-model', source: 'project' });
      expect(documentation.semantic.state).toBe('configured');
      expect(documentation.content).toMatchObject({ present: true, proposals: ['docs/ideas'] });

      // Sessions are off, but what the files set for the agents is still shown.
      expect(execution.sessionsEnabled).toEqual({
        value: false,
        source: 'project',
        defaultValue: false,
      });
      expect(execution.agentInstructions).toEqual({ value: 'AGENTS.md', source: 'default' });
      expect(agents.map(({ providerId, enabled }) => [providerId, enabled])).toEqual([
        ['claude', { value: true, source: 'project', defaultValue: false }],
        ['codex', { value: false, source: 'local', projectValue: true, defaultValue: false }],
        ['antigravity', { value: false, source: 'default' }],
      ]);

      expect(git).toMatchObject({
        status: 'available',
        enabled: { value: true, source: 'project' },
        baseRef: { value: 'main', source: 'local' },
        worktreesRoot: { source: 'default' },
        allowedBranches: { source: 'unset' },
      });
    });
  });

  it('gives the default a file replaces: the value in use when no file sets one', async () => {
    await write('.nevo/config.yaml', EVERY_PROJECT_SETTING);
    await write('.nevo/local/config.yaml', everyLocalSetting());
    const set = await readAll();
    await write('.nevo/config.yaml', NO_SETTING);
    await write('.nevo/local/config.yaml', NO_LOCAL_SETTING);
    const unset = await readAll();

    const replaced = [...set].filter(([, { defaultValue }]) => defaultValue !== undefined);
    expect(
      Object.fromEntries(replaced.map(([path, { defaultValue }]) => [path, defaultValue])),
    ).toEqual(
      Object.fromEntries(
        [...unset]
          .filter(([, { source }]) => source === 'default')
          .map(([path, { value }]) => [path, value]),
      ),
    );
    expect(replaced).toHaveLength(23);
    // Every setting is set in the first read, so none of them hides a missing default.
    expect([...set].filter(([, { source }]) => source === 'default' || source === 'unset')).toEqual(
      [],
    );
  });

  it('shows the users and the steps of a workflow with their roles', async () => {
    await withApp(projectApp, async (running) => {
      const { users, definitions } = await settingsOf(running);

      expect(users.items[0]).toEqual({
        id: 'ada',
        name: 'Ada',
        assignments: [{ role: 'admin', scope: {} }],
        passwordAccounts: ['ada-login'],
        oidcAccounts: [{ providerId: 'company', email: 'ada@example.test' }],
      });
      expect(definitions.status === 'available' && definitions.workflows[0]?.steps).toEqual([
        // No agent role of that id is defined, so it has no title.
        expect.objectContaining({
          id: 'write',
          executors: ['agent', 'human'],
          role: { id: 'writer' },
        }),
        { id: 'accept', title: 'Accept', purpose: 'Accepted.', kind: 'work', executors: ['human'] },
      ]);
    });
  });

  it('asks for a restart when the files differ from the loaded ones, Git settings aside', async () => {
    await withApp(projectApp, async (running) => {
      expect((await settingsOf(running)).restartRequired).toBe(false);

      await write('.nevo/config.yaml', PROJECT.replace('[main]', '[main, release]'));
      const git = await settingsOf(running);
      expect(git.restartRequired).toBe(false);
      expect(git.git).toMatchObject({ protectedBranches: { value: ['main', 'release'] } });

      await write('.nevo/local/config.yaml', LOCAL.replaceAll('5000', '6000'));
      const changed = await settingsOf(running);
      expect(changed.restartRequired).toBe(true);
      expect(changed.server.port.value).toBe(5000);
    });
  });

  it('follows the docs settings without a restart, and never a local docs.root', async () => {
    await withApp(projectApp, async (running) => {
      const docs = (text: string) => PROJECT.replace('search: { semantic: true }', text);
      await write('.nevo/config.yaml', docs('root: guides'));
      await write('.nevo/local/config.yaml', `${LOCAL}docs: { root: elsewhere }\n`);
      await write('guides/docs.yaml', 'exclude: [old]\n');
      const { restartRequired, documentation } = await settingsOf(running);

      expect(restartRequired).toBe(false);
      expect(documentation.root).toEqual({
        value: 'guides',
        source: 'project',
        defaultValue: 'docs',
      });
      expect(documentation.semantic).toEqual({
        enabled: { value: false, source: 'default' },
        state: 'off',
      });
      expect(documentation.content).toMatchObject({
        file: 'guides/docs.yaml',
        exclude: ['guides/old'],
      });

      await write('guides/docs.yaml', 'exclude: 3\n');
      const refused = await settingsOf(running);
      expect(refused.documentation.root.value).toBe('guides');
      expect(refused.documentation.content).toEqual({ status: 'unavailable', reason: 'docs-file' });
    });
  });

  it('says that the key of the reranking server is missing, after a missing embedding key', async () => {
    // A key of spaces is none for the reranker.
    const reranking = (extra = '') =>
      `${LOCAL}${extra}  reranking: { baseUrl: 'http://127.0.0.1:8081', minScore: 0.5, apiKeyEnv: BLANK_KEY }\n`;
    const stateOf = async (running: Running) =>
      (await settingsOf(running)).documentation.semantic.state;

    await write('.nevo/local/config.yaml', reranking());
    await withApp(projectApp, async (running) => {
      expect(await stateOf(running)).toBe('missing-reranking-api-key');
    });

    await write('.nevo/local/config.yaml', reranking('    apiKeyEnv: ABSENT_KEY\n'));
    await withApp(projectApp, async (running) => {
      expect(await stateOf(running)).toBe('missing-api-key');
    });
  });

  it('shows the ignored messages only where the list has an effect', async () => {
    await write(
      '.nevo/local/config.yaml',
      LOCAL.replace(
        'codex: { enabled: false }',
        'codex: { compatibility: { ignoreUnknownFrames: [extra] } }\n    claude: { compatibility: { ignoreUnknownFrames: [extra] } }',
      ),
    );
    await withApp(projectApp, async (running) => {
      const { agents } = await settingsOf(running);

      expect(agents.map((agent) => [agent.providerId, agent.ignoreUnknownFrames])).toEqual([
        ['claude', { value: ['extra'], source: 'local' }],
        ['codex', undefined],
        ['antigravity', { source: 'unset' }],
      ]);
    });
  });

  it('says that the documentation folder does not exist', async () => {
    await withApp(projectApp, async (running) => {
      await write(
        '.nevo/config.yaml',
        PROJECT.replace('search: { semantic: true }', 'root: missing'),
      );
      const { documentation } = await settingsOf(running);

      expect(documentation.root).toMatchObject({ value: 'missing', source: 'project' });
      expect(documentation.content).toEqual({ status: 'unavailable', reason: 'folder' });
    });
  });

  it('names no shared instructions when nobody set them and the project has no AGENTS.md', async () => {
    await rm(join(root, 'AGENTS.md'));
    await withApp(projectApp, async (running) => {
      expect((await settingsOf(running)).execution.agentInstructions).toEqual({ source: 'unset' });
    });
  });

  it('says that a replaced project value is not valid, without the value', async () => {
    await withApp(projectApp, async (running) => {
      await write(
        '.nevo/config.yaml',
        PROJECT.replace('git:\n', "git:\n  worktrees: { baseRef: '' }\n"),
      );

      const { git } = await settingsOf(running);
      expect(git).toMatchObject({
        status: 'available',
        baseRef: { value: 'main', source: 'local', projectRefused: true },
      });
      expect(git).not.toHaveProperty('baseRef.projectValue');
    });
  });

  it('names the broken file and the line, without its content', async () => {
    await withApp(projectApp, async (running) => {
      await write('.nevo/local/config.yaml', 'specs: {}\ngit: { token: client-secret-value');
      const response = await running.read('ada');

      expect(response.body).not.toContain('client-secret-value');
      expect(response.json<Settings>().git).toEqual({
        status: 'unavailable',
        reason: 'invalid',
        problem: 'Invalid YAML in the local configuration at line 2.',
      });
    });
  });

  it('says what is wrong with refused Git settings', async () => {
    await withApp(projectApp, async (running) => {
      await write('.nevo/local/config.yaml', LOCAL.replace('git:\n', 'git:\n  enabled: maybe\n'));

      expect((await settingsOf(running)).git).toEqual({
        status: 'unavailable',
        reason: 'invalid',
        problem: 'Local git.enabled must be a boolean.',
      });
    });
  });

  it('keeps Git when only the worktree folder is refused', async () => {
    await withApp(projectApp, async (running) => {
      await write(
        '.nevo/local/config.yaml',
        LOCAL.replace('git:\n', 'git:\n  worktreesRoot: inside\n'),
      );

      expect((await settingsOf(running)).git).toMatchObject({
        status: 'available',
        worktreesRoot: { source: 'unset' },
      });
    });
  });

  it('keeps the other pages when files are broken after the start', async () => {
    await withApp(projectApp, async (running) => {
      await write('.nevo/config.yaml', 'git: { token: client-secret-value');
      await write('.nevo/definitions/workflow/small.yaml', 'kind: workflow\n');
      await write('docs/docs.yaml', 'token: client-secret-value\n');
      const { read } = running;
      const response = await read('ada');

      expect(response.body).not.toContain('client-secret-value');
      expect(response.json<Settings>()).toMatchObject({
        restartRequired: true,
        git: {
          status: 'unavailable',
          reason: 'invalid',
          problem: 'Invalid YAML in the project configuration at line 1.',
        },
        documentation: {
          root: { source: 'unset' },
          content: { status: 'unavailable', reason: 'settings' },
        },
        definitions: {
          status: 'available',
          workflows: [],
          problems: [{ source: 'workflow/small.yaml' }],
        },
        server: { host: { value: '127.0.0.1' } },
      });
    });
  });

  it('serves a demo Runtime with the shipped definitions and no Git', async () => {
    await withApp(demoApp, async (running) => {
      const { git, definitions } = await settingsOf(running);

      expect(git).toEqual({ status: 'unavailable', reason: 'not-served' });
      expect(
        definitions.status === 'available' && definitions.specificationTypes.map(({ id }) => id),
      ).toEqual(['architecture', 'feature', 'minimal', 'cross-module']);
    });
  });
});
