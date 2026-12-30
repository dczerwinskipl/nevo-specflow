import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import type {
  AgentRoleInstructions,
  Setting,
  Settings,
  SettingsFileError,
} from '@nevo/specflow-contracts/settings';
import {
  definitionOfSkill,
  readAgentDefinitions,
  readProjectDefinitions,
  renderSkill,
  stampGeneratedSkill,
} from '@nevo/specflow-engine';
import cookie from '@fastify/cookie';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

function projectSource(loaded: LoadedRuntimeConfig) {
  const home = projectHome();

  return {
    loaded,
    readDocuments,
    projectRoot: root,
    environment: { PROJECT_KEY: 'environment-secret', BLANK_KEY: ' ' },
    roles: specFlowRoleCapabilities(),
    git: () => readProjectGit(home.context),
    definitions: () => readProjectDefinitions(home),
  };
}

/** The Settings routes behind the real sign-in and roles, over the files of the test. */
async function projectApp(
  loaded: LoadedRuntimeConfig,
  store: InMemoryAuthenticationStore,
  options: Parameters<typeof createSettingsFeature>[0] = { source: projectSource(loaded) },
) {
  const { config } = loaded;
  const settings = createSettingsFeature(options);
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
      read: (userId, url = '/api/settings') => {
        const session =
          userId && store.createSession({ userId, authenticatedWith: { kind: 'password' } });

        return app.inject({
          method: 'GET',
          url,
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
  readonly read: (userId?: string, url?: string) => Promise<LightMyRequestResponse>;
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
  integration: local
  worktrees: { branchPattern: 'work/{key}', baseRef: main, buildOutput: [publish] }
  commits: { protectedBranches: [main], allowedBranches: [work/*], auto: { documents: true } }
  hosting: { provider: github, host: git.example.test }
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
    expect(replaced).toHaveLength(24);
    // Every setting is set in the first read, so none of them hides a missing default.
    expect([...set].filter(([, { source }]) => source === 'default' || source === 'unset')).toEqual(
      [],
    );
  });

  it('gives how a specification is closed with the default Git decides', async () => {
    const integrationOf = async (setting: string, defaultIntegration: 'pull-request' | 'local') => {
      await write('.nevo/local/config.yaml', NO_LOCAL_SETTING);
      await write('.nevo/config.yaml', `${NO_SETTING}\ngit: { enabled: true${setting} }`);
      let git: Settings['git'] | undefined;
      const app: typeof projectApp = (loaded, store) => {
        const source = projectSource(loaded);

        return projectApp(loaded, store, {
          source: { ...source, git: async () => ({ ...(await source.git()), defaultIntegration }) },
        });
      };

      await withApp(app, async (running) => {
        ({ git } = await settingsOf(running));
      });

      return git?.status === 'available' ? git.integration : undefined;
    };

    expect(await integrationOf('', 'pull-request')).toEqual({
      value: 'pull-request',
      source: 'default',
    });
    // What the page needs to say that there is no remote.
    expect(await integrationOf(', integration: pull-request', 'local')).toEqual({
      value: 'pull-request',
      source: 'project',
      defaultValue: 'local',
    });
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
      ).toEqual([
        'architecture',
        'feature',
        'minimal',
        'new-product',
        'visual-identity',
        'cross-module',
      ]);
    });
  });
});

describe('the Git host in GET /api/settings', () => {
  const TOKEN = 'token-nobody-may-see';

  /** Settings of a project with a remote at `host`; the program answers with `printed`. */
  async function hostingOf(host: string, local = '', printed?: string) {
    await write('.nevo/local/config.yaml', `${NO_LOCAL_SETTING}\ngit: { hosting: { ${local} } }`);
    await write('.nevo/config.yaml', `${NO_SETTING}\ngit: { enabled: true }`);
    const runProgram = vi.fn(() => Promise.resolve(printed));
    let body = '';
    const app: typeof projectApp = (loaded, store) => {
      const source = projectSource(loaded);

      return projectApp(loaded, store, {
        source: {
          ...source,
          environment: { MY_TOKEN: TOKEN },
          runProgram,
          git: async () => {
            const git = await source.git();

            return { ...git, hosting: { ...git.hosting, repository: { host, path: 'team/app' } } };
          },
        },
      });
    };

    await withApp(app, async ({ read }) => {
      ({ body } = await read('ada'));
    });
    expect(body).not.toContain(TOKEN);
    const { git } = JSON.parse(body) as Settings;

    return { hosting: git.status === 'available' ? git.hosting : undefined, runProgram };
  }

  it('is recognised from the remote, with whether the program has a login', async () => {
    const recognised = {
      status: 'ready',
      provider: { value: 'github', source: 'default' },
      providerName: 'GitHub',
      host: { value: 'github.com', source: 'default' },
      signIn: {
        kind: 'program',
        name: 'GitHub CLI',
        command: 'gh auth login --hostname github.com',
        signedIn: true,
      },
    };

    expect((await hostingOf('github.com', '', TOKEN)).hosting).toEqual(recognised);
    expect((await hostingOf('github.com')).hosting).toEqual({
      ...recognised,
      signIn: { ...recognised.signIn, signedIn: false },
    });
  });

  it('names the variable of an own host and whether it is set, without running a program', async () => {
    const own = 'provider: github, tokenEnv: { git.example.test: MY_TOKEN }';
    const { hosting, runProgram } = await hostingOf('git.example.test', own);

    expect(hosting).toEqual({
      status: 'ready',
      provider: { value: 'github', source: 'local' },
      providerName: 'GitHub',
      host: { value: 'git.example.test', source: 'default' },
      signIn: { kind: 'variable', variable: { value: 'MY_TOKEN', source: 'local' }, present: true },
    });
    expect(runProgram).not.toHaveBeenCalled();
  });

  it('says why there is none to read, and looks for no token then', async () => {
    const off = await hostingOf('github.com', 'provider: none', TOKEN);
    const unsupported = await hostingOf('gitlab.com', '', TOKEN);
    const unknown = await hostingOf('git.example.test', '', TOKEN);

    expect(off.hosting).toEqual({
      status: 'switched-off',
      provider: { value: 'none', source: 'local', defaultValue: 'github' },
      host: { value: 'github.com', source: 'default' },
    });
    expect(unsupported.hosting).toEqual({
      status: 'unsupported',
      provider: { value: 'gitlab', source: 'default' },
      providerName: 'GitLab',
      host: { value: 'gitlab.com', source: 'default' },
    });
    expect(unknown.hosting).toEqual({
      status: 'unknown-host',
      provider: { source: 'unset' },
      host: { value: 'git.example.test', source: 'default' },
    });
    for (const { runProgram } of [off, unsupported, unknown]) {
      expect(runProgram).not.toHaveBeenCalled();
    }
  });
});

describe('GET /api/settings/file', () => {
  const file = (running: Running, path: string, userId?: string) =>
    running.read(userId, `/api/settings/file?path=${encodeURIComponent(path)}`);

  it('answers an administrator with a Markdown file of the project, without URL credentials', async () => {
    const text = 'See https://me:file-secret@example.test/a';
    await write('docs/guide.md', text);

    await withApp(projectApp, async (running) => {
      expect((await file(running, 'docs/guide.md')).statusCode).toBe(401);
      for (const limited of ['bob', 'eve', 'kim']) {
        expect((await file(running, 'docs/guide.md', limited)).statusCode, limited).toBe(403);
      }

      const answer = await file(running, 'docs/guide.md', 'ada');

      expect(answer.statusCode).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.json()).toEqual({
        relativePath: 'docs/guide.md',
        name: 'guide.md',
        kind: 'text',
        mediaType: 'text/markdown',
        size: text.length,
        tooLarge: false,
        text: 'See https://<hidden>@example.test/a',
      });
    });
  });

  it('says why it refuses a file', async () => {
    await write('.env.md', 'SECRET=1');
    await write('.nevo/local/scratch/session.md', 'Notes of an agent.');
    await write('docs/guide.md', '# Guide');
    await write('docs/large.md', 'x'.repeat(1024 * 1024 + 1));
    await symlink(join(root, '.nevo'), join(root, 'linked'), 'junction');

    await withApp(projectApp, async (running) => {
      const refusal = async (path: string) => {
        const answer = await file(running, path, 'ada');
        const { code, reason } = answer.json<SettingsFileError>();

        return [answer.statusCode, code, reason];
      };

      const denied = 'WORKSPACE_FILE_ACCESS_DENIED';

      expect(await refusal('docs/docs.yaml')).toEqual([403, denied, 'not-markdown']);
      expect(await refusal('../outside.md')).toEqual([403, denied, 'outside']);
      expect(await refusal('docs/../docs/guide.md')).toEqual([403, denied, 'outside']);
      expect(await refusal(join(root, 'docs/guide.md'))).toEqual([403, denied, 'outside']);
      expect(await refusal('/docs/guide.md')).toEqual([403, denied, 'outside']);
      expect(await refusal(pathToFileURL(join(root, 'docs/guide.md')).href)).toEqual([
        403,
        denied,
        'outside',
      ]);
      expect(await refusal('.env.md')).toEqual([403, denied, 'excluded']);
      for (const path of ['.nevo/local/scratch/session.md', '.nevo/./local/scratch/session.md']) {
        expect(await refusal(path), path).toEqual([403, denied, 'excluded']);
      }

      expect(await refusal('.nevo/local/notes.md')).toEqual([403, denied, 'excluded']);
      expect(await refusal('linked/config.md')).toEqual([403, denied, 'link']);
      expect(await refusal('docs')).toEqual([403, denied, 'not-a-file']);
      expect(await refusal('docs/none.md')).toEqual([404, 'WORKSPACE_FILE_NOT_FOUND', 'not-found']);
      expect(await refusal('docs/large.md')).toEqual([
        413,
        'WORKSPACE_FILE_TOO_LARGE',
        'too-large',
      ]);
      expect(await refusal('docs/a:b.md')).toEqual([
        400,
        'WORKSPACE_FILE_INVALID_PATH',
        'invalid-path',
      ]);
      expect((await running.read('ada', '/api/settings/file')).json()).toMatchObject({
        statusCode: 400,
        code: 'FST_ERR_VALIDATION',
      });
    });
  });
});

describe('GET /api/settings/agent-roles/:roleId/instructions', () => {
  const GENERATED = '.agents/skills/nevo-agents-writer/SKILL.md';
  const role = (id: string, fields = '') =>
    write(
      `.nevo/definitions/agent-archetype/${id}.yaml`,
      `kind: agent-archetype\nschemaVersion: 1\nid: ${id}\ntitle: The ${id}\ndescription: Works.\nproviders: []\n${fields}`,
    );
  const profile = (id: string) =>
    write(
      `.nevo/agents/definitions/${id}.yaml`,
      `
version: 1
id: nevo-agents:${id}
name: ${id} profile
description: Works.
selection: { modes: [explicit] }
knowledge: { required: [guide] }
instructions:
  - { id: role, title: Role, source: ../instructions/role.md, required: true, applies: always, delivery: inline }
  - { id: git, title: Git, source: ../instructions/git.md, required: false, applies: { when: committing }, delivery: reference }
`,
    );

  beforeEach(async () => {
    await write('.nevo/agents/instructions/role.md', 'See https://me:part-secret@example.test\n');
    await write('.nevo/agents/instructions/git.md', 'Commit small.\n');
    await write(
      'docs/index.generated.json',
      JSON.stringify({
        docs: [{ id: 'guide', title: 'Guide', status: 'current', file: 'docs/guide.md' }],
      }),
    );
    await profile('writer');
    await role('writer', `profile: ${GENERATED}\n`);
  });

  async function build(): Promise<void> {
    const definition = definitionOfSkill(readAgentDefinitions(root), GENERATED);
    if (!definition || !('agent' in definition)) {
      throw new Error('The writer definition did not load');
    }

    await write(
      GENERATED,
      renderSkill(root, definition.agent, join(root, GENERATED), 'embed').content,
    );
  }

  const read = async (running: Running, roleId = 'writer') => {
    const answer = await running.read('ada', `/api/settings/agent-roles/${roleId}/instructions`);
    expect(answer.statusCode, answer.body).toBe(200);

    return answer.json<AgentRoleInstructions>();
  };

  it('gives the parts of a generated skill with who else uses them, without URL credentials', async () => {
    await role('editor', 'profile: .claude/skills/nevo-agents-editor/SKILL.md\n');
    await profile('editor');
    await profile('unused');
    await build();
    const usedBy = [
      { kind: 'role', id: 'editor', title: 'The editor' },
      { kind: 'profile', id: 'nevo-agents:unused', title: 'unused profile' },
    ];

    await withApp(projectApp, async (running) => {
      expect(await read(running)).toEqual({
        roleId: 'writer',
        skill: {
          kind: 'generated',
          path: GENERATED,
          file: { status: 'available' },
          state: 'current',
          definition: {
            status: 'available',
            file: '.nevo/agents/definitions/writer.yaml',
            parts: [
              {
                id: 'role',
                title: 'Role',
                required: true,
                file: '.nevo/agents/instructions/role.md',
                text: 'See https://<hidden>@example.test',
                delivery: 'text',
                usedBy,
              },
              {
                id: 'git',
                title: 'Git',
                appliesWhen: 'committing',
                required: false,
                file: '.nevo/agents/instructions/git.md',
                text: 'Commit small.',
                delivery: 'link',
                usedBy,
              },
            ],
            documents: [{ id: 'guide', title: 'Guide', file: 'docs/guide.md' }],
          },
        },
      });
    });
  });

  it('follows the files: missing, a folder, outdated, edited, an invalid and a removed definition', async () => {
    await withApp(projectApp, async (running) => {
      const skill = async () => (await read(running)).skill;

      expect(await skill()).toMatchObject({
        kind: 'generated',
        file: { status: 'missing' },
        definition: { status: 'available', parts: [{ id: 'role' }, { id: 'git' }] },
      });
      expect(await skill()).not.toHaveProperty('state');

      await mkdir(join(root, GENERATED), { recursive: true });
      expect(await skill()).toMatchObject({ file: { status: 'unusable', reason: 'not-a-file' } });
      await rm(join(root, GENERATED), { recursive: true });

      await build();
      await write('.nevo/agents/instructions/role.md', 'Changed.\n');
      expect(await skill()).toMatchObject({ state: 'outdated' });

      await rm(join(root, '.nevo/agents/instructions/role.md'));
      const invalid = await skill();
      expect(invalid).toMatchObject({
        kind: 'generated',
        file: { status: 'available' },
        definition: {
          status: 'invalid',
          file: '.nevo/agents/definitions/writer.yaml',
          message:
            ".nevo/agents/definitions/writer.yaml: cannot read instruction source '../instructions/role.md'",
        },
      });
      expect(invalid).not.toHaveProperty('state');

      await rm(join(root, '.nevo/agents/definitions/writer.yaml'));
      expect(await skill()).toMatchObject({
        kind: 'generated',
        definition: { status: 'missing' },
      });

      await profile('writer');
      await write(GENERATED, '# Mine\n');
      await write('.nevo/agents/instructions/role.md', 'Back.\n');
      expect(await skill()).toMatchObject({ kind: 'generated', state: 'edited' });
    });
  });

  it('answers a hand-written skill, a role without a skill and one with neither', async () => {
    await write('skills/review.md', '# Review\nRead first.\n## Report\nBriefly.\n');
    await role('manual', 'profile: skills/review.md\ninstructions: Be kind.\n');
    await role('gone', 'profile: skills/none.md\n');
    await role('text', 'instructions: Be kind.\n');
    await role('bare');

    await withApp(projectApp, async (running) => {
      expect(await read(running, 'manual')).toEqual({
        roleId: 'manual',
        instructions: 'Be kind.',
        skill: {
          kind: 'manual',
          path: 'skills/review.md',
          file: { status: 'available' },
          sections: [
            { title: 'Review', text: 'Read first.' },
            { title: 'Report', text: 'Briefly.' },
          ],
        },
      });
      expect(await read(running, 'gone')).toEqual({
        roleId: 'gone',
        skill: { kind: 'unknown', path: 'skills/none.md', file: { status: 'missing' } },
      });
      expect(await read(running, 'text')).toEqual({ roleId: 'text', instructions: 'Be kind.' });
      expect(await read(running, 'bare')).toEqual({ roleId: 'bare' });
    });
  });

  it('leaves out the text of an instruction Settings may not show', async () => {
    await write('.nevoignore', '.nevo/agents/instructions/git.md\n');

    await withApp(projectApp, async (running) => {
      const { skill } = await read(running);
      const parts =
        skill?.kind === 'generated' && skill.definition.status === 'available'
          ? skill.definition.parts
          : [];

      expect(parts.map(({ id, text }) => [id, text !== undefined])).toEqual([
        ['role', true],
        ['git', false],
      ]);
    });
  });

  it('shows no instruction behind a link', async () => {
    await rename(join(root, '.nevo/agents/instructions'), join(root, 'elsewhere'));
    await symlink(join(root, 'elsewhere'), join(root, '.nevo/agents/instructions'), 'junction');

    await withApp(projectApp, async (running) => {
      const answer = await read(running);

      expect(answer.skill).toMatchObject({
        definition: { status: 'available', parts: [{ id: 'role' }, { id: 'git' }] },
      });
      expect(JSON.stringify(answer)).not.toContain('"text":');
    });
  });

  it('keeps the other roles when the folder of the definitions cannot be read', async () => {
    await build();
    await write('skills/review.md', '# Review\n');
    await role('manual', 'profile: skills/review.md\n');
    await role('bare');
    await rm(join(root, '.nevo/agents/definitions'), { recursive: true });
    await write('.nevo/agents/definitions', 'text');

    await withApp(projectApp, async (running) => {
      expect((await read(running)).skill).toEqual({
        kind: 'generated',
        path: GENERATED,
        file: { status: 'available' },
        definition: {
          status: 'invalid',
          file: '.nevo/agents/definitions',
          message: '.nevo/agents/definitions is not a folder',
        },
      });
      expect((await read(running, 'manual')).skill).toMatchObject({ kind: 'manual' });
      expect(await read(running, 'bare')).toEqual({ roleId: 'bare' });
    });
  });

  it('hides the credentials of a URL where the message of an invalid definition is cut', async () => {
    const start = '.nevo/agents/definitions/writer.yaml has unknown field(s): ';
    // The "@" is past the 300 characters of a message, the password before them.
    const field = `${'x'.repeat(260 - start.length)}https://me:cut-secret${'y'.repeat(40)}@host`;
    await write(
      '.nevo/agents/definitions/writer.yaml',
      `version: 1\nid: nevo-agents:writer\n"${field}": 1\n`,
    );

    await withApp(projectApp, async (running) => {
      const answer = JSON.stringify(await read(running));

      expect(answer).toContain('https://<hidden>@host');
      expect(answer).not.toContain('cut-secret');
    });
  });

  it('knows the skill SpecFlow ships from one whose definition is gone', async () => {
    const path = '.agents/skills/nevo-specflow/SKILL.md';
    await write(
      path,
      stampGeneratedSkill('---\nname: nevo-specflow\n---', ['# SpecFlow\n\nUse it.']),
    );
    await role('shipped', `profile: ${path}\n`);

    await withApp(projectApp, async (running) => {
      expect((await read(running, 'shipped')).skill).toEqual({
        kind: 'generated',
        path,
        file: { status: 'available' },
        definition: { status: 'built-in', sections: [{ title: 'SpecFlow', text: 'Use it.' }] },
      });
    });
  });

  it('marks a role with a skill problem in the list of roles', async () => {
    await role('gone', 'profile: skills/none.md\n');
    await role('folder', 'profile: skills\n');
    await role('hidden', 'profile: skills/hidden.md\n');
    await role('manual', 'profile: skills/review.md\n');
    await role('broken', 'profile: .claude/skills/nevo-agents-broken/SKILL.md\n');
    await role('bare');
    await write('.nevoignore', 'skills/hidden.md\n');
    await write('skills/hidden.md', '# Hidden\n');
    await write('skills/review.md', '# Review\n');
    await write('.nevo/agents/definitions/broken.yaml', 'version: 1\nid: nevo-agents:broken\n');
    await write('.claude/skills/nevo-agents-broken/SKILL.md', '# Built before\n');
    await build();
    // Outdated: said on the page of the role, not in the list.
    await write('.nevo/agents/instructions/role.md', 'Changed.\n');

    await withApp(projectApp, async (running) => {
      const problems = async () => {
        const { definitions } = await settingsOf(running);
        const roles = definitions.status === 'available' ? definitions.agentRoles : [];

        return Object.fromEntries(roles.map(({ id, skillProblem }) => [id, skillProblem]));
      };

      expect(await problems()).toEqual({
        bare: undefined,
        broken: 'invalid-definition',
        folder: 'unusable',
        gone: 'missing',
        hidden: undefined,
        manual: undefined,
        writer: undefined,
      });

      // Without the file no agent can start, whatever its definition says.
      await rm(join(root, '.claude/skills/nevo-agents-broken/SKILL.md'));
      expect(await problems()).toMatchObject({ broken: 'missing' });
    });
  });

  it('refuses a caller without the capability and an unknown role', async () => {
    const url = (id: string) => `/api/settings/agent-roles/${id}/instructions`;

    await withApp(projectApp, async (running) => {
      for (const limited of ['bob', 'eve', 'kim']) {
        expect((await running.read(limited, url('writer'))).statusCode, limited).toBe(403);
      }

      const unknown = await running.read('ada', url('nobody'));

      expect(unknown.statusCode).toBe(404);
      expect(unknown.json()).toMatchObject({ code: 'SETTINGS_AGENT_ROLE_NOT_FOUND' });
    });
  });

  it('is unavailable without the definitions of the project', async () => {
    const url = '/api/settings/agent-roles/writer/instructions';
    await rm(join(root, '.nevo/definitions'), { recursive: true });
    await write('.nevo/definitions', 'text');

    await withApp(projectApp, async (running) => {
      const answer = await running.read('ada', url);

      expect(answer.statusCode).toBe(503);
      expect(answer.json()).toMatchObject({ code: 'SETTINGS_UNAVAILABLE' });
    });
  });
});

it('has neither read in a Runtime composed without configuration files', async () => {
  const unconfigured: typeof projectApp = (loaded, store) => projectApp(loaded, store, {});

  await withApp(unconfigured, async (running) => {
    for (const url of ['file?path=AGENTS.md', 'agent-roles/writer/instructions']) {
      const answer = await running.read('ada', `/api/settings/${url}`);

      expect(answer.statusCode, url).toBe(503);
      expect(answer.json()).toMatchObject({ code: 'SETTINGS_UNAVAILABLE' });
    }
  });
});
