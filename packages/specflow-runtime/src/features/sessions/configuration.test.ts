import { describe, expect, it } from 'vitest';
import { parseSessionsFeatureConfig } from './configuration';

const enableAll = {
  enabled: true,
  providers: {
    mock: { enabled: true },
    claude: { enabled: true },
    codex: { enabled: true },
    antigravity: { enabled: true },
  },
};

describe('Session configuration: product defaults, project config, and local overrides', () => {
  it('is disabled by default without project or local enablement', () => {
    const disabled = {
      enabled: false,
      providers: { mock: { enabled: false } },
      maxConcurrentAgents: 3,
      webEnabled: true,
    };
    expect(parseSessionsFeatureConfig({ project: undefined })).toEqual(disabled);
    expect(
      parseSessionsFeatureConfig({
        project: { providers: { claude: { enabled: true } } },
        local: { providers: { claude: { enabled: true } } },
      }),
    ).toEqual(disabled);
  });

  it('defaults providers to false and enables those turned on in project or local', () => {
    expect(
      parseSessionsFeatureConfig({
        project: { enabled: true, providers: { claude: { enabled: true } } },
      }),
    ).toEqual({
      enabled: true,
      providers: {
        mock: { enabled: false },
        claude: { enabled: true },
        codex: { enabled: false },
        antigravity: { enabled: false },
      },
      withheld: [
        { providerId: 'codex', reason: 'not-enabled' },
        { providerId: 'antigravity', reason: 'not-enabled' },
      ],
      maxConcurrentAgents: 3,
      webEnabled: true,
    });
  });

  it('allows local config to override feature enablement, provider enablement, and executable', () => {
    expect(
      parseSessionsFeatureConfig({
        project: enableAll,
        local: {
          providers: {
            mock: { enabled: false },
            claude: { executable: '/opt/claude/claude' },
            codex: { enabled: false, executable: '/opt/codex/codex' },
          },
        },
      }),
    ).toEqual({
      enabled: true,
      providers: {
        mock: { enabled: false },
        claude: { enabled: true, executable: '/opt/claude/claude' },
        codex: { enabled: false, executable: '/opt/codex/codex' },
        antigravity: { enabled: true },
      },
      withheld: [
        { providerId: 'mock', reason: 'not-enabled' },
        { providerId: 'codex', reason: 'not-enabled' },
      ],
      maxConcurrentAgents: 3,
      webEnabled: true,
    });

    expect(
      parseSessionsFeatureConfig({
        project: { enabled: false },
        local: { enabled: true, providers: { codex: { enabled: true } } },
      }),
    ).toEqual({
      enabled: true,
      providers: {
        mock: { enabled: false },
        claude: { enabled: false },
        codex: { enabled: true },
        antigravity: { enabled: false },
      },
      withheld: [
        { providerId: 'claude', reason: 'not-enabled' },
        { providerId: 'antigravity', reason: 'not-enabled' },
      ],
      maxConcurrentAgents: 3,
      webEnabled: true,
    });
  });

  it('supports transitional legacy allowed in project config and rejects conflicting allowed+enabled', () => {
    expect(
      parseSessionsFeatureConfig({
        project: { enabled: true, providers: { claude: { allowed: true } } },
      }).providers.claude,
    ).toEqual({ enabled: true });

    expect(() =>
      parseSessionsFeatureConfig({
        project: { enabled: true, providers: { claude: { allowed: true, enabled: false } } },
      }),
    ).toThrow(/specify either 'enabled' or legacy 'allowed', not both/u);
  });

  it.each([
    [
      'an executable in project config',
      { project: { enabled: true, providers: { codex: { enabled: true, executable: '/x' } } } },
      /sessions\.providers\.codex\.executable is a workstation path.*\.nevo\/local\/config\.yaml/u,
    ],
    [
      'allowed in local config',
      { project: enableAll, local: { providers: { claude: { allowed: true } } } },
      /sessions\.providers\.claude\.allowed is deprecated/u,
    ],
  ])('refuses %s', (_name, documents, error) => {
    expect(() => parseSessionsFeatureConfig(documents)).toThrow(error);
  });

  it('rejects misspelled providers, keys and untyped values', () => {
    for (const documents of [
      { project: { enable: true } },
      { project: { enabled: 'true' } },
      { project: { providers: { cluade: { enabled: true } } } },
      { project: { providers: { claude: { enabled: 'true' } } } },
      { project: { providers: { claude: { allowUnsafe: true } } } },
      { project: enableAll, local: { providers: { claude: { enabled: 'true' } } } },
      { project: enableAll, local: { providers: { claude: { executable: 'claude' } } } },
      { project: enableAll, local: { providers: { mock: { executable: '/x' } } } },
      { project: enableAll, local: { providers: { codex: { allowUnsafe: true } } } },
      { project: enableAll, local: { providerz: {} } },
    ]) {
      expect(() => parseSessionsFeatureConfig(documents)).toThrow();
    }
  });

  it('keeps the test-only mock apart from the real providers', () => {
    expect(
      parseSessionsFeatureConfig({
        project: { enabled: true, providers: { mock: { enabled: true } } },
      }),
    ).toEqual({
      enabled: true,
      providers: {
        mock: { enabled: true },
        claude: { enabled: false },
        codex: { enabled: false },
        antigravity: { enabled: false },
      },
      withheld: [
        { providerId: 'claude', reason: 'not-enabled' },
        { providerId: 'codex', reason: 'not-enabled' },
        { providerId: 'antigravity', reason: 'not-enabled' },
      ],
      maxConcurrentAgents: 3,
      webEnabled: true,
    });
    const realOnly = parseSessionsFeatureConfig({
      project: { enabled: true, providers: { claude: { enabled: true } } },
    });
    expect(realOnly.providers.mock).toEqual({ enabled: false });
    expect(realOnly.withheld?.map((entry) => entry.providerId)).not.toContain('mock');
  });

  it('limits concurrent agents with local override, defaulting to 3', () => {
    const limit = (maxConcurrentAgents: unknown) =>
      parseSessionsFeatureConfig({ project: { ...enableAll, maxConcurrentAgents } })
        .maxConcurrentAgents;
    expect(limit(undefined)).toBe(3);
    expect(limit(1)).toBe(1);
    expect(limit(8)).toBe(8);
    for (const invalid of [0, 17, 2.5, '3']) {
      expect(() => limit(invalid)).toThrow('sessions.maxConcurrentAgents must be a whole number');
    }

    expect(
      parseSessionsFeatureConfig({ project: enableAll, local: { maxConcurrentAgents: 6 } })
        .maxConcurrentAgents,
    ).toBe(6);
  });

  it("names the repository's instructions for agents as a repository file, with local override", () => {
    expect(
      parseSessionsFeatureConfig({
        project: { ...enableAll, agentInstructions: '.nevo/agent-instructions.md' },
      }).agentInstructions,
    ).toBe('.nevo/agent-instructions.md');
    expect(
      parseSessionsFeatureConfig({
        project: { ...enableAll, agentInstructions: '.nevo/agent-instructions.md' },
        local: { agentInstructions: 'docs/agents.md' },
      }).agentInstructions,
    ).toBe('docs/agents.md');
    expect(parseSessionsFeatureConfig({ project: enableAll }).agentInstructions).toBeUndefined();
    for (const invalid of ['', '/etc/passwd', '../AGENTS.md', 'a\\b.md', 'C:/AGENTS.md']) {
      expect(() =>
        parseSessionsFeatureConfig({ project: { ...enableAll, agentInstructions: invalid } }),
      ).toThrow('sessions.agentInstructions must be a file of the repository');
    }
  });

  it('lets the project override provider-recommended work modes with a local override', () => {
    const config = parseSessionsFeatureConfig({
      project: {
        ...enableAll,
        providers: {
          ...enableAll.providers,
          codex: { enabled: true, defaultModeId: 'unrestricted' },
        },
      },
      local: { providers: { codex: { defaultModeId: 'default' } } },
    });
    expect(config.providers.codex?.defaultModeId).toBe('default');
    expect(
      parseSessionsFeatureConfig({
        project: {
          ...enableAll,
          providers: {
            ...enableAll.providers,
            claude: { enabled: true, defaultModeId: 'bypassPermissions' },
          },
        },
      }).providers.claude?.defaultModeId,
    ).toBe('bypassPermissions');
    expect(() =>
      parseSessionsFeatureConfig({
        project: {
          ...enableAll,
          providers: {
            ...enableAll.providers,
            codex: { enabled: true, defaultModeId: 'unsafe mode' },
          },
        },
      }),
    ).toThrow('sessions.providers.codex.defaultModeId must name a supported mode');
  });

  it('has the web on by default, and off when the project or the workstation switched it off', () => {
    const web = (project?: unknown, local?: unknown) =>
      parseSessionsFeatureConfig({
        project: project === undefined ? enableAll : { ...enableAll, web: project },
        ...(local === undefined ? {} : { local: { web: local } }),
      }).webEnabled;
    expect(web()).toBe(true);
    expect(web({})).toBe(true);
    expect(web({ enabled: false })).toBe(false);
    expect(web({ enabled: false }, { enabled: true })).toBe(false);
    expect(web(undefined, { enabled: false })).toBe(false);
    expect(web({ enabled: true }, { enabled: false })).toBe(false);
    for (const invalid of ['off', { enabled: 'no' }, { on: true }]) {
      expect(() => web(invalid)).toThrow('sessions.web');
    }
  });
  it('takes the browser that draws pages from the local config only', () => {
    const browser = { executable: '/opt/browser/chrome' };
    expect(
      parseSessionsFeatureConfig({ project: enableAll, local: { browser } }).browserExecutable,
    ).toBe(browser.executable);
    expect(() => parseSessionsFeatureConfig({ project: { ...enableAll, browser } })).toThrow(
      'Move it to sessions.browser in .nevo/local/config.yaml',
    );
    for (const [invalid, reason] of [
      [{ executable: 'chrome' }, 'sessions.browser.executable must be an absolute'],
      [{ path: '/opt/chrome' }, 'path'],
      ['/opt/chrome', 'sessions.browser'],
    ] as const) {
      expect(() =>
        parseSessionsFeatureConfig({ project: enableAll, local: { browser: invalid } }),
      ).toThrow(reason);
    }
  });

  it('names the variable with the key of the photo service, never the key', () => {
    const photos = (apiKeyEnv: unknown) => ({ photos: { apiKeyEnv } });
    const project = { ...enableAll, ...photos('TEAM_KEY') };
    expect(parseSessionsFeatureConfig({ project }).photosKeyEnv).toBe('TEAM_KEY');
    expect(parseSessionsFeatureConfig({ project, local: photos('MINE') }).photosKeyEnv).toBe(
      'MINE',
    );
    expect(parseSessionsFeatureConfig({ project: enableAll })).not.toHaveProperty('photosKeyEnv');
    for (const key of ['abc-123-secret', 'aB3xYz9SecretKey']) {
      const parse = () => parseSessionsFeatureConfig({ project: enableAll, local: photos(key) });
      expect(parse).toThrow('the name of an environment variable, not the key');
      expect(parse).not.toThrow(key);
    }

    expect(() =>
      parseSessionsFeatureConfig({ project: { ...enableAll, photos: { apiKey: 'x' } } }),
    ).toThrow('sessions.photos');
  });

  it('takes the logging of Codex error output from the local config only', () => {
    const codex = (logErrorOutput: unknown) => ({ providers: { codex: { logErrorOutput } } });
    const project = { enabled: true, providers: { codex: { enabled: true } } };

    expect(
      parseSessionsFeatureConfig({ project, local: codex(true) }).providers.codex,
    ).toMatchObject({ enabled: true, logErrorOutput: true });
    expect(parseSessionsFeatureConfig({ project }).providers.codex).not.toHaveProperty(
      'logErrorOutput',
    );
    expect(() => parseSessionsFeatureConfig({ project: codex(true) })).toThrow('workstation-local');
    expect(() => parseSessionsFeatureConfig({ project, local: codex('yes') })).toThrow(
      'sessions.providers.codex.logErrorOutput',
    );
    expect(() =>
      parseSessionsFeatureConfig({
        project,
        local: { providers: { claude: { logErrorOutput: true } } },
      }),
    ).toThrow('sessions.providers.claude');
  });

  it('validates local per-provider compatibility overrides and rejects them in project config or on mock', () => {
    const parsed = parseSessionsFeatureConfig({
      project: enableAll,
      local: {
        providers: {
          claude: {
            compatibility: {
              additionalBuiltinPlugins: ['cc-plugin-new'],
              ignoreUnknownFrames: ['system/new_notice'],
            },
          },
          codex: {
            compatibility: {
              ignoreUnknownFrames: ['thread/realtime/started'],
            },
          },
          antigravity: {
            compatibility: {
              ignoreUnknownFrames: ['custom_telemetry'],
            },
          },
        },
      },
    });
    expect(parsed.providers.claude?.compatibility).toEqual({
      additionalBuiltinPlugins: ['cc-plugin-new'],
      ignoreUnknownFrames: ['system/new_notice'],
    });
    expect(parsed.providers.codex?.compatibility).toEqual({
      ignoreUnknownFrames: ['thread/realtime/started'],
    });
    expect(parsed.providers.antigravity?.compatibility).toEqual({
      ignoreUnknownFrames: ['custom_telemetry'],
    });

    for (const invalid of [
      {
        project: {
          enabled: true,
          providers: {
            claude: { enabled: true, compatibility: { additionalBuiltinPlugins: ['x'] } },
          },
        },
      },
      {
        project: enableAll,
        local: { providers: { mock: { compatibility: { ignoreUnknownFrames: ['x'] } } } },
      },
      {
        project: enableAll,
        local: { providers: { codex: { compatibility: { additionalBuiltinPlugins: ['x'] } } } },
      },
      {
        project: enableAll,
        local: { providers: { claude: { compatibility: { relaxed: true } } } },
      },
      {
        project: enableAll,
        local: { providers: { claude: { compatibility: { env: { FOO: '1' } } } } },
      },
      {
        project: enableAll,
        local: { providers: { claude: { compatibility: { additionalBuiltinPlugins: [''] } } } },
      },
      {
        project: enableAll,
        local: {
          providers: { claude: { compatibility: { ignoreUnknownFrames: ['turn/completed'] } } },
        },
      },
      {
        project: enableAll,
        local: {
          providers: { codex: { compatibility: { ignoreUnknownFrames: ['item/started'] } } },
        },
      },
      {
        project: enableAll,
        local: {
          providers: { antigravity: { compatibility: { ignoreUnknownFrames: ['step_update'] } } },
        },
      },
      {
        project: enableAll,
        local: {
          providers: { codex: { compatibility: { ignoreUnknownFrames: ['custom/approval'] } } },
        },
      },
    ]) {
      expect(() => parseSessionsFeatureConfig(invalid)).toThrow();
    }
  });
});
