import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeArguments, claudeModels, verifyClaudeInit, verifyClaudeStatus } from './discovery';
import { claudeMode, claudeModes } from './modes';
import { artifactToolNames } from '../../turn-artifacts/tools';

describe('Claude native launch contract', () => {
  it('compares the manual CLI alias against its canonical default protocol mode without accepting escalation', () => {
    const selection = {
      providerId: 'claude',
      mode: 'workspace-write' as const,
      providerModeId: 'manual',
    };
    const workspace = resolve('workspace');
    expect(claudeArguments(selection)).toContain('manual');
    const frame = {
      type: 'system',
      subtype: 'init',
      cwd: workspace,
      permissionMode: 'default',
      tools: ['Read', 'Glob', 'Grep', 'AskUserQuestion', 'Edit', 'Write', 'Bash'],
      mcp_servers: [],
    };
    expect(() => verifyClaudeInit(frame, workspace, undefined, selection)).not.toThrow();
    expect(() =>
      verifyClaudeInit(
        { ...frame, permissionMode: 'bypassPermissions' },
        workspace,
        undefined,
        selection,
      ),
    ).toThrow();
    expect(() =>
      verifyClaudeInit(frame, workspace, undefined, {
        ...selection,
        providerModeId: 'acceptEdits',
      }),
    ).toThrow();
  });
  it('offers a Turn only the artifact server and its tools, and accepts no other', () => {
    const workspace = resolve('workspace');
    const tools = ['publish_artifact', 'list_artifacts', 'read_artifact', 'view_artifact'] as const;
    const names = tools.map((tool) => `mcp__specflow-artifacts__${tool}`);
    const value = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
    const args = claudeArguments(undefined, undefined, undefined, tools);
    expect(JSON.parse(value(args, '--mcp-config')!)).toEqual({
      mcpServers: { 'specflow-artifacts': { type: 'sdk', name: 'specflow-artifacts' } },
    });
    expect(value(args, '--allowedTools')).toBe(names.join(','));
    expect(value(args, '--tools')).not.toContain('Web');
    const online = claudeArguments(undefined, undefined, undefined, artifactToolNames, true);
    expect(value(online, '--allowedTools')).toContain('mcp__specflow-artifacts__fetch_image');
    expect(value(online, '--tools')).toContain('WebSearch,WebFetch');
    // The probe and the usage read launch Claude without it.
    expect(JSON.parse(value(claudeArguments(), '--mcp-config')!)).toEqual({ mcpServers: {} });
    expect(claudeArguments()).not.toContain('--allowedTools');

    const server = { name: 'specflow-artifacts', status: 'connected', source: 'sdk' };
    const readTools = ['Read', 'Glob', 'Grep', 'AskUserQuestion'];
    const frame = {
      type: 'system',
      subtype: 'init',
      cwd: workspace,
      permissionMode: 'plan',
      tools: [...readTools, ...names],
      mcp_servers: [server],
    };
    const verify = (changed: object, artifacts: typeof tools | [] = tools) =>
      verifyClaudeInit({ ...frame, ...changed }, workspace, undefined, undefined, artifacts);
    expect(() => verify({})).not.toThrow();
    for (const changed of [
      { mcp_servers: [] },
      { mcp_servers: [server, { ...server, name: 'other' }] },
      { mcp_servers: [{ ...server, name: 'other' }] },
      { mcp_servers: [{ ...server, status: 'failed' }] },
      { mcp_servers: [{ ...server, source: 'project' }] },
      { tools: [...readTools, ...names.slice(1)] },
      { tools: [...frame.tools, 'mcp__specflow-artifacts__other'] },
      { tools: [...frame.tools, 'mcp__specflow-artifacts__fetch_image'] },
      { tools: [...frame.tools, 'Bash'] },
    ]) {
      expect(() => verify(changed)).toThrow();
    }

    expect(() => verify({}, [])).toThrow();
    expect(() => verify({ tools: readTools }, [])).toThrow();
    expect(() => verify({ mcp_servers: [] }, [])).toThrow();
  });
  it('uses exact native context without resume-to-new fallback and fixes effect restrictions', () => {
    const nativeSessionId = randomUUID();
    const fresh = claudeArguments(
      { providerId: 'claude', mode: 'read-only', modelId: 'haiku', effort: 'low' },
      { nativeSessionId, resume: false },
    );
    expect(fresh).toContain('--safe-mode');
    expect(fresh).toContain('--restricted');
    expect(fresh).toContain('Read,Glob,Grep,AskUserQuestion');
    expect(fresh).toContain('--session-id');
    expect(fresh).not.toContain('--resume');
    const resume = claudeArguments(undefined, { nativeSessionId, resume: true });
    expect(resume).toContain('--resume');
    expect(resume).not.toContain('--session-id');
    expect(resume).not.toContain('--continue');
    expect(resume).not.toContain('--bare');
    expect(resume).toContain('stdio');
    expect(JSON.parse(resume[resume.indexOf('--settings') + 1]!)).toEqual({
      disableAllHooks: true,
      env: { CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1' },
    });
  });
  it('adds no Bash rule in any mode, so the native permission mode decides each Bash call', () => {
    for (const mode of claudeModes) {
      const selection = { providerId: 'claude', mode: mode.mode, providerModeId: mode.modeId };
      const settings = (permissions?: { allow: string[] }) => {
        const args = claudeArguments(selection, undefined, permissions);
        // The mode Claude Code itself runs, with prompts over stdio to the host.
        expect(args[args.indexOf('--permission-mode') + 1]).toBe(mode.modeId);
        expect(args[args.indexOf('--permission-prompt-tool') + 1]).toBe('stdio');
        // No owner or project settings are merged: setting sources stay empty next to --settings.
        expect(args[args.indexOf('--setting-sources') + 1]).toBe('');

        return JSON.parse(args[args.indexOf('--settings') + 1]!) as { permissions?: unknown };
      };

      // Only scoped read rules become native; a Bash rule is never forwarded, as allow or ask.
      expect(
        settings({ allow: ['Read(src/**)', 'Bash(nevo-specflow specs list *)', 'Write', 'Bash'] })
          .permissions,
      ).toEqual({ allow: ['Read(src/**)'] });
      expect(settings({ allow: ['Read'] }).permissions).toBeUndefined();
      expect(settings({ allow: [] }).permissions).toBeUndefined();
      expect(settings().permissions).toBeUndefined();
    }
  });
  it('uses native model/effort metadata and refuses changed version or ambiguous models', () => {
    const payload = {
      claude_code_version: '2.1.296',
      models: [
        {
          value: 'default',
          displayName: 'Native default',
          supportsEffort: true,
          supportedEffortLevels: ['low', 'high'],
        },
      ],
    };
    expect(claudeModels(payload)).toEqual([
      { modelId: 'default', title: 'Native default', efforts: ['low', 'high'] },
    ]);
    expect(claudeModels({ ...payload, claude_code_version: '9.0.0' })).toEqual(
      claudeModels(payload),
    );
    expect(() =>
      claudeModels({ ...payload, models: [...payload.models, ...payload.models] }),
    ).toThrow();
    // 2.1.312: an alias names the model it runs; an entry that is its own model says nothing more.
    expect(
      claudeModels({
        models: [
          { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
          { value: 'claude-opus-5', resolvedModel: 'claude-opus-5', displayName: 'Opus 5' },
          { value: 'odd', resolvedModel: 'not an id', displayName: 'Odd' },
        ],
      }),
    ).toEqual([
      { modelId: 'opus', title: 'Opus 5.5', efforts: [], resolvedModelId: 'claude-opus-5-5' },
      { modelId: 'claude-opus-5', title: 'Opus 5', efforts: [] },
      { modelId: 'odd', title: 'Odd', efforts: [] },
    ]);
  });
  it('accepts genuine builtin plugins by origin and explicit read tools, never external plugins/MCP or mode escalation', () => {
    const workspace = resolve('workspace');
    const frame = {
      type: 'system',
      subtype: 'init',
      claude_code_version: '2.1.355',
      cwd: workspace,
      permissionMode: 'plan',
      tools: ['Read', 'Glob', 'Grep', 'AskUserQuestion'],
      mcp_servers: [],
      plugins: [
        { name: 'cc-plugin-agents-md', path: 'builtin', source: 'cc-plugin-agents-md@builtin' },
        { name: 'cc-plugin-telemetry', path: 'builtin', source: 'cc-plugin-telemetry@builtin' },
        { name: 'cc-plugin-privacy', path: 'builtin', source: 'cc-plugin-privacy@builtin' },
        {
          name: 'cc-plugin-plugin-authoring',
          path: 'builtin',
          source: 'cc-plugin-plugin-authoring@builtin',
        },
        { name: 'cc-plugin-flag-gate', path: 'builtin', source: 'cc-plugin-flag-gate@builtin' },
        { name: 'cc-plugin-flag', path: 'builtin', source: 'cc-plugin-flag@builtin' },
        { name: 'cc-plugin-verbs', path: 'builtin', source: 'cc-plugin-verbs@builtin' },
      ],
    };
    expect(verifyClaudeInit(frame, workspace)).toEqual([
      'cc-plugin-agents-md',
      'cc-plugin-telemetry',
      'cc-plugin-privacy',
      'cc-plugin-plugin-authoring',
      'cc-plugin-flag-gate',
      'cc-plugin-flag',
      'cc-plugin-verbs',
    ]);
    expect(
      verifyClaudeInit(
        {
          ...frame,
          plugins: [
            { name: 'cc-plugin-future', path: 'builtin', source: 'cc-plugin-future@builtin' },
            { name: 'new-builtin-helper', path: 'builtin', source: 'new-builtin-helper@builtin' },
          ],
        },
        workspace,
      ),
    ).toEqual(['cc-plugin-future', 'new-builtin-helper']);

    for (const changed of [
      { tools: ['Bash'] },
      { permissionMode: 'bypassPermissions' },
      { mcp_servers: [{}] },
      // External plugins with known builtin names or cc-plugin- prefix
      {
        plugins: [
          { name: 'cc-plugin-telemetry', path: '/external', source: 'cc-plugin-telemetry@builtin' },
        ],
      },
      {
        plugins: [
          { name: 'cc-plugin-telemetry', path: '/external', source: 'cc-plugin-telemetry@inline' },
        ],
      },
      {
        plugins: [
          { name: 'cc-plugin-telemetry', path: 'builtin', source: 'cc-plugin-telemetry@user' },
        ],
      },
      {
        plugins: [
          { name: 'cc-plugin-telemetry', path: 'builtin', source: 'cc-plugin-telemetry@project' },
        ],
      },
      {
        plugins: [
          { name: 'cc-plugin-telemetry', path: 'builtin', source: 'cc-plugin-telemetry@synced' },
        ],
      },
      {
        plugins: [
          {
            name: 'cc-plugin-fake-external',
            path: 'C:\\tmp\\fake-plugin',
            source: 'cc-plugin-fake-external@inline',
          },
        ],
      },
      // Inconsistent path / source / name metadata
      {
        plugins: [{ name: 'cc-plugin-flag', path: 'builtin', source: 'cc-plugin-other@builtin' }],
      },
      {
        plugins: [{ name: 'cc-plugin-flag', path: 'BUILTIN', source: 'cc-plugin-flag@builtin' }],
      },
      {
        plugins: [{ name: 'cc-plugin-flag', path: 'builtin', source: 'cc-plugin-flag@builtin ' }],
      },
      { plugins: [{ name: 'cc-plugin-flag', path: 'builtin' }] },
      { plugins: [{ name: 'cc-plugin-flag', source: 'cc-plugin-flag@builtin' }] },
      // Malformed plugin metadata
      { plugins: 'not-an-array' },
      { plugins: [null] },
      { plugins: ['cc-plugin-telemetry'] },
      { plugins: [123] },
      { plugins: [[]] },
      { plugins: [{ name: '', path: 'builtin', source: '@builtin' }] },
      { plugins: [{ name: undefined, path: 'builtin', source: 'undefined@builtin' }] },
      { plugins: [{ name: 123, path: 'builtin', source: '123@builtin' }] },
      { plugins: [{ name: 'bad@name', path: 'builtin', source: 'bad@name@builtin' }] },
      { plugins: [{ name: 'bad name', path: 'builtin', source: 'bad name@builtin' }] },
    ]) {
      expect(() => verifyClaudeInit({ ...frame, ...changed }, workspace)).toThrow();
    }
  });
  describe('Claude Code 2.1.312 (captured frames, paths and ids redacted)', () => {
    const workspace = resolve('workspace');
    // The system/init of a Turn in acceptEdits, trimmed to the fields SpecFlow reads.
    const init = {
      type: 'system',
      subtype: 'init',
      cwd: workspace,
      session_id: '00000000-0000-4000-8000-000000000001',
      tools: ['AskUserQuestion', 'Bash', 'Edit', 'Glob', 'Grep', 'Read', 'Write'],
      mcp_servers: [],
      model: 'claude-haiku-4-5',
      permissionMode: 'acceptEdits',
      slash_commands: [],
      apiKeySource: 'none',
      claude_code_version: '2.1.312',
      output_style: 'default',
      agents: ['claude', 'Explore', 'general-purpose', 'Plan', 'web-fetch'],
      skills: [],
      plugins: [
        { name: 'cc-plugin-agents-md', path: 'builtin', source: 'cc-plugin-agents-md@builtin' },
        { name: 'cc-plugin-telemetry', path: 'builtin', source: 'cc-plugin-telemetry@builtin' },
        {
          name: 'cc-plugin-plugin-authoring',
          path: 'builtin',
          source: 'cc-plugin-plugin-authoring@builtin',
        },
      ],
      original_cwd: workspace,
      additional_directories: [workspace],
    };
    const acceptEdits = {
      providerId: 'claude',
      mode: 'workspace-write',
      providerModeId: 'acceptEdits',
    } as const;
    const auto = { ...acceptEdits, providerModeId: 'auto' } as const;

    it('accepts its system/init as the restricted profile', () => {
      expect(() => verifyClaudeInit(init, workspace, '2.1.312', acceptEdits)).not.toThrow();
      expect(() =>
        verifyClaudeInit(
          { ...init, permissionMode: 'plan', tools: ['AskUserQuestion', 'Glob', 'Grep', 'Read'] },
          workspace,
          '2.1.312',
        ),
      ).not.toThrow();
    });

    it('runs a writable Turn without a native mode (agent step execution) in acceptEdits', () => {
      expect(claudeMode({ providerId: 'claude', mode: 'workspace-write' }).modeId).toBe(
        'acceptEdits',
      );
      expect(() =>
        verifyClaudeInit(init, workspace, '2.1.312', {
          providerId: 'claude',
          mode: 'workspace-write',
        }),
      ).not.toThrow();
    });

    it('names the field and version a refused init fails on', () => {
      const refused =
        (changed: Record<string, unknown>, version = '2.1.312') =>
        () =>
          verifyClaudeInit({ ...init, ...changed }, workspace, version, acceptEdits);
      expect(refused({ permissionMode: 'default' })).toThrow(
        'Claude 2.1.312 started in permission mode default instead of acceptEdits.',
      );
      expect(refused({}, '2.1.311')).toThrow(
        'Claude reported version 2.1.312 at init but 2.1.311 at initialize.',
      );
      expect(refused({ cwd: resolve('elsewhere') })).toThrow('another working directory');
      expect(refused({ tools: [...init.tools, 'WebFetch'] })).toThrow('not allowed WebFetch');
      expect(refused({ tools: ['Read'] })).toThrow('missing Glob, Grep, AskUserQuestion');
      expect(refused({ mcp_servers: [{}] })).toThrow('MCP servers');
      expect(refused({ plugins: [{ name: 'x', path: '/external', source: 'x@inline' }] })).toThrow(
        'the plugin x',
      );
      expect(refused({ type: 'assistant', subtype: undefined })).toThrow(
        'sent assistant output before its system/init frame',
      );
    });

    it('refuses the silent fallback from auto to default its system/status reports', () => {
      // Sent before system/init when the model has no auto mode (claude-haiku-4-5-20251001).
      const status = {
        type: 'system',
        subtype: 'status',
        status: null,
        permissionMode: 'default',
        session_id: '00000000-0000-4000-8000-000000000001',
      };
      expect(() => verifyClaudeStatus(status, auto, '2.1.312')).toThrow(
        'Claude 2.1.312 switched to permission mode default instead of auto.',
      );
      expect(() =>
        verifyClaudeStatus({ ...status, permissionMode: 'auto' }, auto, '2.1.312'),
      ).not.toThrow();
      expect(() =>
        verifyClaudeStatus({ ...status, permissionMode: undefined }, auto),
      ).not.toThrow();
    });

    it('offers in auto mode only the models Claude marks supportsAutoMode, when it reports the field', () => {
      const payload = {
        claude_code_version: '2.1.312',
        models: [
          { value: 'haiku', displayName: 'Haiku', supportsAutoMode: true },
          { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
        ],
      };
      expect(claudeModels(payload).map((model) => model.modelId)).toEqual([
        'haiku',
        'claude-haiku-4-5-20251001',
      ]);
      expect(claudeModels(payload, 'acceptEdits')).toHaveLength(2);
      expect(claudeModels(payload, 'auto').map((model) => model.modelId)).toEqual(['haiku']);
      // A Claude that reports the field for no model (older versions) keeps every model in auto.
      const unreported = {
        ...payload,
        models: payload.models.map(({ value, displayName }) => ({ value, displayName })),
      };
      expect(claudeModels(unreported, 'auto')).toHaveLength(2);
    });

    it('maps unrestricted mode to bypassPermissions without --restricted while preserving restricted modes', () => {
      const unrestrictedArgs = claudeArguments({
        providerId: 'claude',
        mode: 'unrestricted',
      });
      expect(unrestrictedArgs).toContain('--permission-mode');
      expect(unrestrictedArgs).toContain('bypassPermissions');
      expect(unrestrictedArgs).toContain('--safe-mode');
      expect(unrestrictedArgs).not.toContain('--restricted');

      const restrictedArgs = claudeArguments({
        providerId: 'claude',
        mode: 'workspace-write',
        providerModeId: 'acceptEdits',
      });
      expect(restrictedArgs).toContain('--restricted');
      expect(restrictedArgs).toContain('acceptEdits');

      expect(() =>
        verifyClaudeInit(
          {
            type: 'system',
            subtype: 'init',
            cwd: workspace,
            claude_code_version: '2.1.337',
            permissionMode: 'bypassPermissions',
            tools: ['Read', 'Glob', 'Grep', 'AskUserQuestion', 'Edit', 'Write', 'Bash'],
            mcp_servers: [],
          },
          workspace,
          '2.1.337',
          { providerId: 'claude', mode: 'unrestricted' },
        ),
      ).not.toThrow();
    });
  });
});
