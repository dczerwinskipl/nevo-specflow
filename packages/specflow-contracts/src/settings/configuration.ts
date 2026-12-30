import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';
import { GIT_HOSTING_PROVIDERS, HOSTING_UNAVAILABLE_REASONS } from '../specs/change-requests';
import { CurrentSpecSectionIdSchema } from '../specs/overview/current';
import { settingSchema, SettingsYamlSchema } from './setting';

const closed = { additionalProperties: false } as const;
const flag = () => settingSchema(Type.Boolean());
const text = () => settingSchema(Type.String({ minLength: 1 }));
const count = () => settingSchema(Type.Integer({ minimum: 0 }));
const decimal = () => settingSchema(Type.Number());

export const ProjectSettingsSchema = Type.Object(
  {
    /** The project folder's name. */
    name: Type.String({ minLength: 1 }),
    /** Absolute project folder on the host. */
    path: Type.String({ minLength: 1 }),
    /** The host name of the computer the Runtime runs on. */
    hostName: Type.String({ minLength: 1 }),
    overviewSections: settingSchema(Type.Array(CurrentSpecSectionIdSchema)),
    yaml: SettingsYamlSchema,
  },
  closed,
);

/**
 * Where pull requests are read from (ADR 0046). Reading this sends no request: `signedIn` and
 * `present` only say that there is a token, never what it is or whether the host accepts it.
 */
export const GitHostingSettingsSchema = Type.Object(
  {
    /** `ready`: SpecFlow can read this host once there is a token. */
    status: closedUnion(['ready', ...HOSTING_UNAVAILABLE_REASONS] as const),
    /** `default`: recognised from the remote. `unset`: there is no remote, or its host is unknown. */
    provider: settingSchema(closedUnion([...GIT_HOSTING_PROVIDERS, 'none'] as const)),
    /** The provider's name, `GitHub`; absent without one. */
    providerName: Type.Optional(Type.String()),
    /** The server. `default`: the host of the remote. */
    host: text(),
    /** Only with `ready`. */
    signIn: Type.Optional(
      Type.Union([
        /** The login of the provider's own program, `GitHub CLI`. */
        Type.Object(
          {
            kind: Type.Literal('program'),
            name: Type.String(),
            signedIn: Type.Boolean(),
            /** The command that signs in. */
            command: Type.String(),
          },
          closed,
        ),
        /** `git.hosting.tokenEnv` names a variable for this host. */
        Type.Object(
          { kind: Type.Literal('variable'), variable: text(), present: Type.Boolean() },
          closed,
        ),
      ]),
    ),
  },
  closed,
);

/** Read from the files on every request: the Engine applies Git settings without a restart. */
export const GitSettingsSchema = Type.Union([
  Type.Object(
    {
      status: Type.Literal('available'),
      /**
       * `defaultValue` is off: Git is off in a project whose files have no `git` section. A project
       * file with a `git` section must set `enabled`.
       */
      enabled: flag(),
      branchPattern: text(),
      /** `HEAD`: the commit checked out in the project folder. */
      baseRef: text(),
      /** Ignored files and folders a Close deletes with the worktree without asking. */
      buildOutput: settingSchema(Type.Array(Type.String())),
      integrationTargetBranch: text(),
      /**
       * How a finished specification gets into the target. The default is `pull-request` in a project
       * with a remote and `local` in one without, where `pull-request` cannot work.
       */
      integration: settingSchema(closedUnion(['pull-request', 'local'] as const)),
      /** `unset`: the configured folder is refused (it is inside the repository). */
      worktreesRoot: text(),
      protectedBranches: settingSchema(Type.Array(Type.String())),
      allowedBranches: settingSchema(Type.Array(Type.String())),
      autoCommitDocuments: flag(),
      hosting: GitHostingSettingsSchema,
      yaml: SettingsYamlSchema,
    },
    closed,
  ),
  /** `invalid`: the files hold Git settings SpecFlow refuses; `not-served`: a demo Runtime. */
  Type.Object(
    {
      status: Type.Literal('unavailable'),
      reason: closedUnion(['invalid', 'not-served'] as const),
      /** What is wrong, in English and without values from the files; absent when not known. */
      problem: Type.Optional(Type.String()),
    },
    closed,
  ),
]);

/** The variable a key is read from. The key itself is never read into an answer. */
export const ApiKeySettingSchema = Type.Object(
  {
    variable: text(),
    /** Whether the variable has a value in the Runtime's environment; absent without a variable. */
    present: Type.Optional(Type.Boolean()),
  },
  closed,
);

/**
 * Whether search by meaning can be used, judged from the settings alone: `configured` does not say
 * that the server answers (a search does). `missing-reranking-api-key`: the embedding endpoint can be
 * used, but the model that checks its results cannot, so a search that finds more by meaning falls back to words.
 */
export const SEMANTIC_SEARCH_STATES = [
  'off',
  'no-endpoint',
  'missing-api-key',
  'missing-reranking-api-key',
  'configured',
] as const;

export const DocumentationSettingsSchema = Type.Object(
  {
    semantic: Type.Object({ enabled: flag(), state: closedUnion(SEMANTIC_SEARCH_STATES) }, closed),
    embeddings: Type.Object(
      {
        protocol: text(),
        baseUrl: text(),
        model: text(),
        apiKey: ApiKeySettingSchema,
        minSimilarity: decimal(),
        dimensions: count(),
        spaceId: text(),
        queryInstruction: text(),
        batchSize: count(),
        timeoutMs: count(),
      },
      closed,
    ),
    /** The optional second model that checks what was found only by meaning. */
    reranking: Type.Object(
      {
        baseUrl: text(),
        minScore: decimal(),
        minQueryLength: count(),
        apiKey: ApiKeySettingSchema,
        timeoutMs: count(),
      },
      closed,
    ),
    /** Never `local`: the documentation of a checkout is where its project file says. */
    root: text(),
    /** `<docs.root>/docs.yaml`, read on every request. */
    content: Type.Union([
      Type.Object(
        {
          status: Type.Literal('available'),
          /** Relative to the project folder. */
          file: Type.String({ minLength: 1 }),
          /** False: there is no file, so every value is the default. */
          present: Type.Boolean(),
          /** Relative to the project folder, for example `docs/ideas`. */
          proposals: Type.Array(Type.String()),
          exclude: Type.Array(Type.String()),
          /** Absent: any value is accepted. */
          scopes: Type.Optional(Type.Array(Type.String())),
          areas: Type.Optional(Type.Array(Type.String())),
          yaml: Type.Optional(Type.String()),
        },
        closed,
      ),
      Type.Object(
        {
          status: Type.Literal('unavailable'),
          /**
           * `settings`: the `docs` settings of a configuration file are refused, so no documentation is
           * read: `root` and `semantic.enabled` are `unset`, `semantic.state` is `off`.
           * `folder`: `docs.root` is not an existing folder.
           * `docs-file`: `<docs.root>/docs.yaml` is invalid, or a link on its path is refused.
           */
          reason: closedUnion(['settings', 'folder', 'docs-file'] as const),
        },
        closed,
      ),
    ]),
    yaml: SettingsYamlSchema,
  },
  closed,
);

export const ExecutionSettingsSchema = Type.Object(
  {
    sessionsEnabled: flag(),
    maxConcurrentAgents: count(),
    /** `default`: `AGENTS.md`, because the project folder has one; `unset`: it has none. */
    agentInstructions: text(),
    yaml: SettingsYamlSchema,
  },
  closed,
);

export const SETTINGS_AGENT_PROVIDERS = ['claude', 'codex', 'antigravity'] as const;

/**
 * What the files set for one agent program. Its state (installed, signed in, version, models,
 * modes) is not a setting: it is the entry of `GET /api/session-providers` with the same id.
 */
export const AgentSettingsSchema = Type.Object(
  {
    providerId: closedUnion(SETTINGS_AGENT_PROVIDERS),
    enabled: flag(),
    /** `unset`: the provider's own verified default mode (its catalogue entry names it). */
    defaultModeId: text(),
    /** `unset`: found automatically. */
    executable: text(),
    /**
     * Messages of the program SpecFlow does not know and ignores. Absent for Codex: SpecFlow ignores
     * all of its unknown messages, whatever the files set.
     */
    ignoreUnknownFrames: Type.Optional(settingSchema(Type.Array(Type.String()))),
    /** Codex only. */
    logErrorOutput: Type.Optional(flag()),
    yaml: SettingsYamlSchema,
  },
  closed,
);

export const ServerSettingsSchema = Type.Object(
  {
    host: text(),
    port: count(),
    /** The address made of the settings above, for example `http://127.0.0.1:4318`. */
    address: Type.String({ minLength: 1 }),
    /** Only programs on the host can reach it. */
    loopback: Type.Boolean(),
    publicOrigin: text(),
    tlsEnabled: flag(),
    certFile: text(),
    keyFile: text(),
    rateLimitMax: count(),
    rateLimitWindowMs: count(),
    yaml: SettingsYamlSchema,
  },
  closed,
);

export type ProjectSettings = Static<typeof ProjectSettingsSchema>;
export type GitHostingSettings = Static<typeof GitHostingSettingsSchema>;
export type GitSettings = Static<typeof GitSettingsSchema>;
export type ApiKeySetting = Static<typeof ApiKeySettingSchema>;
export type SemanticSearchState = (typeof SEMANTIC_SEARCH_STATES)[number];
export type DocumentationSettings = Static<typeof DocumentationSettingsSchema>;
export type ExecutionSettings = Static<typeof ExecutionSettingsSchema>;
export type AgentSettings = Static<typeof AgentSettingsSchema>;
export type ServerSettings = Static<typeof ServerSettingsSchema>;
