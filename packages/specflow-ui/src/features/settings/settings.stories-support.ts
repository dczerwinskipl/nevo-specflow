import { stringify } from 'yaml';
import {
  HIDDEN_SETTING_VALUE,
  type Setting,
  type Settings,
  type SettingsYaml,
} from '@nevo/specflow-contracts/settings';
import {
  agentRole,
  brokenDefinitions,
  longWorkflow,
  minimalDefinitions,
  repositoryDefinitions,
} from './settingsDefinitions.stories-support';

const project = <T>(value: T, defaultValue?: T): Setting<T> => ({
  value,
  source: 'project',
  ...(defaultValue === undefined ? {} : { defaultValue }),
});
const byDefault = <T>(value: T): Setting<T> => ({ value, source: 'default' });
const host = <T>(value: T, projectValue?: T, defaultValue?: T): Setting<T> => ({
  value,
  source: 'local',
  ...(projectValue === undefined ? {} : { projectValue }),
  ...(defaultValue === undefined ? {} : { defaultValue }),
});
const unset = { source: 'unset' } as const;

const yaml = (committed?: object, local?: object): SettingsYaml => ({
  ...(committed ? { project: stringify(committed) } : {}),
  ...(local ? { local: stringify(local) } : {}),
});

const BUILD_OUTPUT = ['bin', 'obj', 'node_modules', 'dist', 'coverage', '*.tsbuildinfo'];

const files = { project: '.nevo/config.yaml', local: '.nevo/local/config.yaml' };

const viewer = ['spec.view', 'session.view', 'docs.view', 'workspace.view'];
const developer = [
  ...viewer,
  'spec.create',
  'spec.manage',
  'spec.close-worktree',
  'spec.close-specification',
  'spec.start-session',
  'spec.update-branch',
  'spec.push-branch',
  'spec.merge-change-request',
  'session.create',
  'session.manage',
  'session.delete',
  'session.execute-write',
  'repository.view',
  'repository.view-worktree',
  'repository.fetch',
];

const roles: Settings['roles'] = [
  { id: 'viewer', capabilities: viewer },
  { id: 'developer', capabilities: developer },
  {
    id: 'admin',
    capabilities: [
      ...developer,
      'session.view-provider-limits',
      'settings.view',
      'settings.manage',
      'project-git.integrate',
      'project-git.close-workspace',
    ],
  },
];

const defaultSections: Settings['project']['overviewSections'] = byDefault([
  'requires-attention',
  'in-progress',
  'not-started',
  'ended',
  'unknown',
]);

type Embeddings = Settings['documentation']['embeddings'];
const defaultEmbeddings: Embeddings = {
  protocol: byDefault('openai-compatible'),
  baseUrl: unset,
  model: unset,
  apiKey: { variable: unset },
  minSimilarity: unset,
  dimensions: unset,
  spaceId: unset,
  queryInstruction: unset,
  batchSize: byDefault(16),
  timeoutMs: byDefault(60_000),
};
const defaultReranking: Settings['documentation']['reranking'] = {
  baseUrl: unset,
  minScore: unset,
  minQueryLength: byDefault(0),
  apiKey: { variable: unset },
  timeoutMs: byDefault(3000),
};

const agent = (
  providerId: Settings['agents'][number]['providerId'],
  overrides: Partial<Settings['agents'][number]> = {},
): Settings['agents'][number] => ({
  providerId,
  enabled: project(true, false),
  defaultModeId: unset,
  executable: unset,
  // Codex skips every message it does not know by itself.
  ...(providerId === 'codex'
    ? { logErrorOutput: byDefault(false) }
    : { ignoreUnknownFrames: unset }),
  yaml: yaml({ sessions: { providers: { [providerId]: { enabled: true } } } }),
  ...overrides,
});

const loopbackServer: Settings['server'] = {
  host: byDefault('127.0.0.1'),
  port: byDefault(4318),
  address: 'http://127.0.0.1:4318',
  loopback: true,
  publicOrigin: unset,
  tlsEnabled: byDefault(false),
  certFile: unset,
  keyFile: unset,
  rateLimitMax: byDefault(300),
  rateLimitWindowMs: byDefault(60_000),
  yaml: yaml(),
};

/** How the SpecFlow repository sets up SpecFlow, on the computer of one of its developers. */
export const repositorySettings: Settings = {
  files,
  restartRequired: false,
  project: {
    name: 'nevo-specflow',
    path: 'C:\\repos\\nevo-specflow',
    hostName: 'DEV-ANNA',
    overviewSections: defaultSections,
    yaml: yaml(),
  },
  git: {
    status: 'available',
    enabled: project(true, false),
    branchPattern: project('feature/{key}-{slug}', 'feature/{key}-{slug}'),
    baseRef: byDefault('origin/main'),
    buildOutput: byDefault(BUILD_OUTPUT),
    integrationTargetBranch: project('main'),
    integration: byDefault('pull-request'),
    worktreesRoot: byDefault('C:\\repos\\nevo-specflow-worktrees'),
    protectedBranches: project(['main'], []),
    allowedBranches: unset,
    autoCommitDocuments: byDefault(false),
    hosting: {
      status: 'ready',
      provider: byDefault('github'),
      providerName: 'GitHub',
      host: byDefault('github.com'),
      signIn: {
        kind: 'program',
        name: 'GitHub CLI',
        signedIn: true,
        command: 'gh auth login --hostname github.com',
      },
    },
    yaml: yaml({
      git: {
        enabled: true,
        integrationTargetBranch: 'main',
        worktrees: { branchPattern: 'feature/{key}-{slug}' },
        commits: { protectedBranches: ['main'] },
      },
    }),
  },
  documentation: {
    semantic: { enabled: project(true, false), state: 'no-endpoint' },
    embeddings: defaultEmbeddings,
    reranking: defaultReranking,
    root: byDefault('docs'),
    content: {
      status: 'available',
      file: 'docs/docs.yaml',
      present: true,
      proposals: ['docs/ideas'],
      exclude: ['docs/templates'],
      scopes: ['shared', 'repo', 'specflow', 'nevo-ui'],
      areas: [
        'ai',
        'workflow',
        'runtime',
        'server',
        'cli',
        'ui',
        'figma',
        'testing',
        'docs',
        'release',
        'security',
        'configuration',
      ],
      yaml: stringify({
        taxonomy: { scopes: ['shared', 'repo', 'specflow', 'nevo-ui'], areas: ['ai', 'workflow'] },
        proposals: ['ideas/'],
        exclude: ['templates/'],
      }),
    },
    yaml: yaml({ docs: { search: { semantic: true } } }),
  },
  definitions: repositoryDefinitions,
  execution: {
    sessionsEnabled: project(true, false),
    maxConcurrentAgents: byDefault(3),
    agentInstructions: project('.nevo/agent-instructions.md'),
    yaml: yaml({
      sessions: { enabled: true, agentInstructions: '.nevo/agent-instructions.md' },
    }),
  },
  agents: [agent('claude'), agent('codex'), agent('antigravity')],
  signIn: {
    mode: project('none'),
    localUserId: 'anna',
    passwordEnabled: project(false),
    oidc: [],
    yaml: yaml(
      {
        runtime: {
          authentication: { mode: 'none', providers: { password: { enabled: false } } },
        },
      },
      { runtime: { authentication: { localUserId: 'anna' } } },
    ),
  },
  users: {
    items: [
      {
        id: 'anna',
        name: 'Anna Nowak',
        assignments: [{ role: 'admin', scope: {} }],
        passwordAccounts: [],
        oidcAccounts: [],
      },
    ],
    yaml: yaml({
      runtime: {
        authentication: { users: { anna: { name: 'Anna Nowak' } } },
        authorization: { assignments: [{ userId: 'anna', role: 'admin' }] },
      },
    }),
  },
  roles,
  server: {
    ...loopbackServer,
    host: project('127.0.0.1'),
    port: project(4318),
    tlsEnabled: project(false),
    yaml: yaml({
      runtime: { server: { host: '127.0.0.1', port: 4318, tls: { enabled: false } } },
    }),
  },
};

/** A project that sets almost nothing: what is in use are the defaults. */
export const minimalSettings: Settings = {
  files: { project: files.project },
  restartRequired: false,
  project: {
    name: 'notes',
    path: '/home/anna/notes',
    hostName: 'laptop',
    overviewSections: defaultSections,
    yaml: yaml(),
  },
  git: {
    status: 'available',
    enabled: byDefault(false),
    branchPattern: byDefault('feature/{key}-{slug}'),
    baseRef: byDefault('HEAD'),
    buildOutput: byDefault(BUILD_OUTPUT),
    integrationTargetBranch: unset,
    integration: unset,
    worktreesRoot: byDefault('/home/anna/notes-worktrees'),
    protectedBranches: byDefault([]),
    allowedBranches: unset,
    autoCommitDocuments: byDefault(false),
    hosting: { status: 'git-off', provider: unset, host: unset },
    yaml: yaml(),
  },
  documentation: {
    semantic: { enabled: byDefault(false), state: 'off' },
    embeddings: defaultEmbeddings,
    reranking: defaultReranking,
    root: byDefault('docs'),
    content: {
      status: 'available',
      file: 'docs/docs.yaml',
      present: false,
      proposals: [],
      exclude: [],
    },
    yaml: yaml(),
  },
  definitions: minimalDefinitions,
  execution: {
    sessionsEnabled: byDefault(false),
    maxConcurrentAgents: byDefault(3),
    agentInstructions: unset,
    yaml: yaml(),
  },
  agents: (['claude', 'codex', 'antigravity'] as const).map((providerId) =>
    agent(providerId, { enabled: byDefault(true), yaml: yaml() }),
  ),
  signIn: {
    mode: project('none'),
    passwordEnabled: project(false),
    oidc: [],
    yaml: yaml({
      runtime: { authentication: { mode: 'none', providers: { password: { enabled: false } } } },
    }),
  },
  users: { items: [], yaml: yaml() },
  roles,
  // `init` writes the address: SpecFlow has no default for it.
  server: {
    ...loopbackServer,
    host: project('127.0.0.1'),
    port: project(4318),
    tlsEnabled: project(false),
    yaml: yaml({
      runtime: { server: { host: '127.0.0.1', port: 4318, tls: { enabled: false } } },
    }),
  },
};

/** A shared server that uses every optional feature, with long names and values set on the host. */
export const fullSettings: Settings = {
  files,
  restartRequired: true,
  project: {
    name: 'customer-relationship-platform-and-integrations',
    path: '/srv/specflow/projects/customer-relationship-platform-and-integrations',
    hostName: 'specflow-prod-eu-central-1.internal.nevo.example',
    overviewSections: project(
      ['in-progress', 'requires-attention', 'not-started'],
      defaultSections.value,
    ),
    yaml: yaml({
      specs: {
        overview: { current: { sections: ['in-progress', 'requires-attention', 'not-started'] } },
      },
    }),
  },
  git: {
    status: 'available',
    enabled: project(true, false),
    branchPattern: project('team/platform/specifications/{key}-{slug}', 'feature/{key}-{slug}'),
    baseRef: project('origin/develop', 'HEAD'),
    buildOutput: byDefault(BUILD_OUTPUT),
    integrationTargetBranch: host('release/2027.1-long-term-support', 'develop'),
    integration: project('local', 'pull-request'),
    worktreesRoot: host(
      '/mnt/fast-storage/specflow/worktrees/customer-relationship-platform',
      undefined,
      '/srv/specflow/projects/customer-relationship-platform-and-integrations-worktrees',
    ),
    protectedBranches: project(['main', 'develop', 'release/2027.1-long-term-support'], []),
    allowedBranches: project(['team/platform/specifications/*', 'hotfix/*']),
    autoCommitDocuments: project(true, false),
    hosting: {
      status: 'ready',
      provider: project('github'),
      providerName: 'GitHub',
      host: project('git.internal.nevo.example:8443', 'ssh.git.internal.nevo.example'),
      signIn: {
        kind: 'variable',
        variable: { value: 'NEVO_GITHUB_ENTERPRISE_TOKEN', source: 'local' },
        present: false,
      },
    },
    yaml: yaml(
      {
        git: {
          enabled: true,
          integrationTargetBranch: 'develop',
          integration: 'local',
          worktrees: {
            branchPattern: 'team/platform/specifications/{key}-{slug}',
            baseRef: 'origin/develop',
          },
          commits: {
            auto: { documents: true },
            protectedBranches: ['main', 'develop', 'release/2027.1-long-term-support'],
            allowedBranches: ['team/platform/specifications/*', 'hotfix/*'],
          },
        },
      },
      {
        git: {
          integrationTargetBranch: 'release/2027.1-long-term-support',
          worktreesRoot: '/mnt/fast-storage/specflow/worktrees/customer-relationship-platform',
        },
      },
    ),
  },
  documentation: {
    semantic: { enabled: project(true, false), state: 'missing-reranking-api-key' },
    embeddings: {
      protocol: project('openai-compatible', 'openai-compatible'),
      baseUrl: host(
        'https://embeddings.internal.nevo.example:8443/v1',
        'https://api.example.com/v1',
      ),
      model: project('Qwen/Qwen3-Embedding-4B'),
      apiKey: { variable: project('SPECFLOW_EMBEDDINGS_API_KEY'), present: true },
      minSimilarity: project(0.42),
      dimensions: project(2560),
      spaceId: project('platform-shared-qwen3-embedding-4b'),
      queryInstruction: project(
        'Given a question about the platform, retrieve the documents that answer it',
      ),
      batchSize: project(64, 16),
      timeoutMs: project(30_000, 60_000),
    },
    reranking: {
      baseUrl: project('https://reranker.internal.nevo.example:8443'),
      minScore: project(0.35),
      minQueryLength: project(22, 0),
      apiKey: { variable: project('SPECFLOW_RERANKER_API_KEY'), present: false },
      timeoutMs: byDefault(3000),
    },
    root: project('documentation', 'docs'),
    content: {
      status: 'available',
      file: 'documentation/docs.yaml',
      present: true,
      proposals: ['documentation/ideas', 'documentation/proposals/architecture'],
      exclude: ['documentation/templates', 'documentation/archive'],
      scopes: ['platform', 'integrations'],
      areas: ['billing', 'identity-and-access-management', 'reporting'],
      yaml: stringify({
        taxonomy: {
          scopes: ['platform', 'integrations'],
          areas: ['billing', 'identity-and-access-management', 'reporting'],
        },
        proposals: ['ideas/', 'proposals/architecture/'],
        exclude: ['templates/', 'archive/'],
      }),
    },
    yaml: yaml(
      {
        docs: { root: 'documentation', search: { semantic: true } },
        ai: {
          embeddings: {
            baseUrl: 'https://api.example.com/v1',
            model: 'Qwen/Qwen3-Embedding-4B',
            apiKeyEnv: 'SPECFLOW_EMBEDDINGS_API_KEY',
            minSimilarity: 0.42,
            dimensions: 2560,
            spaceId: 'platform-shared-qwen3-embedding-4b',
            queryInstruction:
              'Given a question about the platform, retrieve the documents that answer it',
            batchSize: 64,
            timeoutMs: 30_000,
          },
          reranking: {
            baseUrl: 'https://reranker.internal.nevo.example:8443',
            minScore: 0.35,
            minQueryLength: 22,
            apiKeyEnv: 'SPECFLOW_RERANKER_API_KEY',
          },
        },
      },
      { ai: { embeddings: { baseUrl: 'https://embeddings.internal.nevo.example:8443/v1' } } },
    ),
  },
  definitions: {
    ...repositoryDefinitions,
    workflows: [...repositoryDefinitions.workflows, longWorkflow],
    agentRoles: repositoryDefinitions.agentRoles.map((role) =>
      role.id === 'implementer'
        ? agentRole({
            ...role,
            sessionPolicy: 'fresh',
            instructions:
              'Read the Task and its acceptance criteria first. Change only what the Task needs, run the tests of the changed packages and describe in the hand-over what a reviewer should look at.',
            providers: [
              {
                provider: 'claude',
                model: 'claude-sonnet-5-5',
                effort: 'high',
                allowedTools: [
                  'Bash(pnpm test:*)',
                  'Bash(pnpm lint:*)',
                  'Bash(git status:*)',
                  'WebFetch(domain:docs.internal.nevo.example)',
                ],
              },
              // No effort: the program's own.
              { provider: 'codex', model: 'gpt-7-codex-preview' },
              { provider: 'antigravity', effort: 'high' },
            ],
          })
        : role,
    ),
  },
  execution: {
    sessionsEnabled: project(true, false),
    maxConcurrentAgents: host(12, 6, 3),
    agentInstructions: project(
      'documentation/engineering/agents/shared-instructions.md',
      'AGENTS.md',
    ),
    yaml: yaml(
      {
        sessions: {
          enabled: true,
          maxConcurrentAgents: 6,
          agentInstructions: 'documentation/engineering/agents/shared-instructions.md',
        },
      },
      { sessions: { maxConcurrentAgents: 12 } },
    ),
  },
  agents: [
    agent('claude', {
      defaultModeId: host('bypassPermissions', 'acceptEdits'),
      executable: host('/opt/agents/claude-code/versions/2.1.355/bin/claude'),
      ignoreUnknownFrames: host(['system/hook_progress', 'system/experimental_notice']),
      yaml: yaml(
        { sessions: { providers: { claude: { enabled: true, defaultModeId: 'acceptEdits' } } } },
        {
          sessions: {
            providers: {
              claude: {
                defaultModeId: 'bypassPermissions',
                executable: '/opt/agents/claude-code/versions/2.1.355/bin/claude',
                compatibility: {
                  ignoreUnknownFrames: ['system/hook_progress', 'system/experimental_notice'],
                },
              },
            },
          },
        },
      ),
    }),
    agent('codex', { logErrorOutput: host(true, undefined, false) }),
    agent('antigravity', {
      enabled: host(false, true, false),
      yaml: yaml(
        { sessions: { providers: { antigravity: { enabled: true } } } },
        { sessions: { providers: { antigravity: { enabled: false } } } },
      ),
    }),
  ],
  signIn: {
    mode: project('required'),
    passwordEnabled: project(true),
    oidc: [
      {
        id: 'entra',
        name: 'Nevo Microsoft Entra ID',
        enabled: true,
        issuer: 'https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0',
        clientId: '11111111-1111-1111-1111-111111111111',
        clientSecretPresent: true,
      },
      {
        id: 'partners',
        name: 'Partner Keycloak',
        enabled: true,
        issuer: 'https://identity.partner.example/realms/specflow',
        clientId: 'specflow',
        clientSecretPresent: false,
      },
      { id: 'legacy', name: 'Legacy SSO', enabled: false, clientSecretPresent: false },
    ],
    yaml: yaml(
      {
        runtime: {
          authentication: {
            mode: 'required',
            providers: {
              password: { enabled: true },
              oidc: {
                instances: {
                  entra: {
                    name: 'Nevo Microsoft Entra ID',
                    enabled: true,
                    issuer:
                      'https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0',
                    clientId: '11111111-1111-1111-1111-111111111111',
                  },
                  partners: {
                    name: 'Partner Keycloak',
                    enabled: true,
                    issuer: 'https://identity.partner.example/realms/specflow',
                    clientId: 'specflow',
                  },
                  legacy: { name: 'Legacy SSO', enabled: false },
                },
              },
            },
          },
        },
      },
      {
        runtime: {
          authentication: {
            providers: { oidc: { instances: { entra: { clientSecret: HIDDEN_SETTING_VALUE } } } },
          },
        },
      },
    ),
  },
  users: {
    items: [
      {
        id: 'anna',
        name: 'Anna Nowak',
        assignments: [{ role: 'admin', scope: {} }],
        passwordAccounts: ['anna'],
        oidcAccounts: [{ providerId: 'entra', email: 'anna.nowak@nevo.example' }],
      },
      {
        id: 'maximilian',
        name: 'Maximilian Alexander von Habsburg-Lothringen',
        assignments: [
          { role: 'viewer', scope: {} },
          { role: 'developer', scope: { specId: 'customer-data-export' } },
        ],
        passwordAccounts: [],
        oidcAccounts: [
          {
            providerId: 'entra',
            email: 'maximilian.alexander.von.habsburg-lothringen@nevo.example',
          },
        ],
      },
      {
        id: 'contractor',
        name: 'Jan Kowalski',
        assignments: [],
        passwordAccounts: ['jan'],
        oidcAccounts: [],
      },
    ],
    yaml: yaml(
      { runtime: { authentication: { users: { anna: { name: 'Anna Nowak' } } } } },
      {
        runtime: {
          authentication: {
            providers: { password: { accounts: { anna: { passwordHash: HIDDEN_SETTING_VALUE } } } },
          },
        },
      },
    ),
  },
  roles,
  server: {
    host: host('0.0.0.0', '127.0.0.1'),
    port: project(443),
    address: 'https://specflow-prod-eu-central-1.internal.nevo.example',
    loopback: false,
    publicOrigin: project('https://specflow.customer-relationship-platform.nevo.example'),
    tlsEnabled: host(true, false),
    certFile: host('/etc/specflow/tls/specflow-prod-eu-central-1.internal.nevo.example.crt'),
    keyFile: host('/etc/specflow/tls/specflow-prod-eu-central-1.internal.nevo.example.key'),
    rateLimitMax: project(100, 300),
    rateLimitWindowMs: project(10_000, 60_000),
    yaml: yaml(
      { runtime: { server: { host: '127.0.0.1', port: 443, tls: { enabled: false } } } },
      { runtime: { server: { host: '0.0.0.0', tls: { enabled: true } } } },
    ),
  },
};

/**
 * Search by meaning that can work, and addresses with credentials in the files: the Runtime hides
 * them.
 */
const hiddenAddresses: Settings = {
  ...repositorySettings,
  documentation: {
    ...repositorySettings.documentation,
    semantic: { enabled: project(true, false), state: 'configured' },
    embeddings: {
      ...defaultEmbeddings,
      baseUrl: host('http://127.0.0.1:8080/v1', HIDDEN_SETTING_VALUE),
      model: project('nomic-embed-text-v2'),
    },
    yaml: yaml(
      {
        docs: { search: { semantic: true } },
        ai: { embeddings: { baseUrl: HIDDEN_SETTING_VALUE, model: 'nomic-embed-text-v2' } },
      },
      { ai: { embeddings: { baseUrl: 'http://127.0.0.1:8080/v1' } } },
    ),
  },
  server: {
    ...repositorySettings.server,
    host: host('127.0.0.1', HIDDEN_SETTING_VALUE),
    publicOrigin: project(HIDDEN_SETTING_VALUE),
  },
};

const { git } = repositorySettings;

/** The project's file has an empty starting point, which the local one replaces. */
const refusedProjectValue: Settings = {
  ...repositorySettings,
  git:
    git.status === 'available'
      ? {
          ...git,
          baseRef: { ...host('develop', undefined, 'HEAD'), projectRefused: true },
          yaml: { ...git.yaml, local: stringify({ git: { worktrees: { baseRef: 'develop' } } }) },
        }
      : git,
};

/** Search on the developer's own server: about a third of the values from each source. */
const mixedSources: Settings = {
  ...repositorySettings,
  documentation: {
    ...repositorySettings.documentation,
    semantic: { enabled: project(true, false), state: 'configured' },
    embeddings: {
      ...defaultEmbeddings,
      baseUrl: host('http://127.0.0.1:11434/v1', 'https://embeddings.internal.nevo.example/v1'),
      model: host('qwen3-embedding:0.6b', 'Qwen/Qwen3-Embedding-4B'),
      minSimilarity: host(0.36, 0.3),
      queryInstruction: host(
        'Given a question about the project, retrieve the documents that answer it',
      ),
      timeoutMs: project(30_000, 60_000),
    },
    yaml: yaml(
      {
        docs: { search: { semantic: true } },
        ai: {
          embeddings: {
            baseUrl: 'https://embeddings.internal.nevo.example/v1',
            model: 'Qwen/Qwen3-Embedding-4B',
            minSimilarity: 0.3,
            timeoutMs: 30_000,
          },
        },
      },
      {
        ai: {
          embeddings: {
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'qwen3-embedding:0.6b',
            minSimilarity: 0.36,
            queryInstruction:
              'Given a question about the project, retrieve the documents that answer it',
          },
        },
      },
    ),
  },
};

/** Files with mistakes in them: Git settings SpecFlow refuses and definitions it cannot use. */
export const faultySettings: Settings = {
  ...repositorySettings,
  git: {
    status: 'unavailable',
    reason: 'invalid',
    problem: 'git.commits.protectedBranches contains a duplicate pattern.',
  },
  definitions: brokenDefinitions,
  documentation: {
    ...repositorySettings.documentation,
    content: { status: 'unavailable', reason: 'docs-file' },
  },
};

/** The host names a worktrees folder inside the repository, which SpecFlow does not use. */
const refusedWorktrees: Settings = {
  ...repositorySettings,
  git:
    git.status === 'available'
      ? {
          ...git,
          worktreesRoot: unset,
          yaml: { ...git.yaml, local: stringify({ git: { worktreesRoot: 'worktrees' } }) },
        }
      : git,
};

/** The project wants pull requests and has no remote for them. */
const pullRequestWithoutRemote: Settings = {
  ...repositorySettings,
  git:
    git.status === 'available'
      ? {
          ...git,
          integration: project('pull-request', 'local'),
          yaml: yaml({ git: { enabled: true, integration: 'pull-request' } }),
        }
      : git,
};

/** The documentation folder the project names is not there. */
const missingDocsFolder: Settings = {
  ...repositorySettings,
  documentation: {
    ...repositorySettings.documentation,
    root: project('documentation', 'docs'),
    content: { status: 'unavailable', reason: 'folder' },
    yaml: yaml({ docs: { root: 'documentation', search: { semantic: true } } }),
  },
};

/** No file sets the shared instructions, so agents read the `AGENTS.md` of the project. */
const agentsFile: Settings = {
  ...repositorySettings,
  execution: {
    ...repositorySettings.execution,
    agentInstructions: byDefault('AGENTS.md'),
    yaml: yaml({ sessions: { enabled: true } }),
  },
};

/** The `docs` settings themselves are refused. */
const refusedDocsSettings: Settings = {
  ...repositorySettings,
  documentation: {
    ...repositorySettings.documentation,
    semantic: { enabled: unset, state: 'off' },
    root: unset,
    content: { status: 'unavailable', reason: 'settings' },
    yaml: yaml({ docs: { root: '../documentation' } }),
  },
};

export const settingsSetups = {
  repository: repositorySettings,
  minimal: minimalSettings,
  full: fullSettings,
  faulty: faultySettings,
  'mixed-sources': mixedSources,
  'refused-project-value': refusedProjectValue,
  'hidden-addresses': hiddenAddresses,
  'refused-worktrees-folder': refusedWorktrees,
  'pull-request-without-remote': pullRequestWithoutRemote,
  'missing-docs-folder': missingDocsFolder,
  'refused-docs-settings': refusedDocsSettings,
  'agents-file': agentsFile,
} as const;
export type SettingsSetup = keyof typeof settingsSetups;
