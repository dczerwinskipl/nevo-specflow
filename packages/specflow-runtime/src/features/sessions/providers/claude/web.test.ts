import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { claudeArguments, verifyClaudeInit } from './discovery';
import { claudeModes, type ClaudeMode } from './modes';
import { answerClaudeWebFetch, claudeWebHooks } from './web';

const selectionOf = (mode: ClaudeMode) => ({
  providerId: 'claude',
  mode: mode.mode,
  providerModeId: mode.modeId,
});
function launched(mode: ClaudeMode, web?: boolean, allow?: string[]) {
  const args = claudeArguments(
    selectionOf(mode),
    undefined,
    allow ? { allow } : undefined,
    false,
    web,
  );
  const value = (flag: string) => args[args.indexOf(flag) + 1]!;

  return {
    tools: value('--tools').split(','),
    rules: (JSON.parse(value('--settings')) as { permissions?: unknown }).permissions,
  };
}

describe('the web in a Claude Turn', () => {
  it.each(claudeModes)('is offered in $modeId, and no page opens unjudged', (mode) => {
    const { tools, rules } = launched(mode, true, ['Read(src/**)']);
    const hook = { PreToolUse: [{ matcher: 'WebFetch', hookCallbackIds: ['web-fetch'] }] };

    expect(tools).toEqual(expect.arrayContaining(['WebSearch', 'WebFetch']));
    expect(tools.includes('Bash')).toBe(mode.mode !== 'read-only');
    // `dontAsk` turns a question into a refusal, so the hook decides there.
    const asks = mode.modeId !== 'dontAsk';
    expect(rules).toEqual({
      allow: ['Read(src/**)', 'WebSearch'],
      ...(asks ? { ask: ['WebFetch'] } : {}),
    });
    expect(claudeWebHooks(mode)).toEqual(asks ? {} : { hooks: hook });
  });

  it.each(claudeModes)('is not there at all in $modeId when it is switched off', (mode) => {
    const { tools, rules } = launched(mode);

    expect(tools).not.toContain('WebSearch');
    expect(tools).not.toContain('WebFetch');
    expect(rules).toBeUndefined();
  });

  it('accepts the web tools at init only when it asked for them, and an account without them', () => {
    const workspace = resolve('workspace');
    const verify = (tools: string[], web: boolean) => () =>
      verifyClaudeInit(
        {
          type: 'system',
          subtype: 'init',
          cwd: workspace,
          permissionMode: 'plan',
          tools: ['Read', 'Glob', 'Grep', 'AskUserQuestion', ...tools],
          mcp_servers: [],
        },
        workspace,
        undefined,
        undefined,
        false,
        web,
      );

    expect(verify(['WebSearch', 'WebFetch'], true)).not.toThrow();
    expect(verify([], true)).not.toThrow();
    expect(verify(['WebSearch', 'WebFetch', 'Bash'], true)).toThrow('not allowed Bash');
    expect(verify(['WebFetch'], false)).toThrow('not allowed WebFetch');
  });

  const refusalOf = (address: unknown) =>
    Promise.resolve(address === 'https://example.com/' ? undefined : 'Not a public page.');

  it('answers the question about a page: allowed as asked, or denied with the reason', async () => {
    const ask = (url: unknown) =>
      answerClaudeWebFetch(
        {
          request: {
            subtype: 'can_use_tool',
            tool_name: 'WebFetch',
            input: { url, prompt: 'Read' },
          },
        },
        refusalOf,
      );

    expect(await ask('https://example.com/')).toEqual({
      behavior: 'allow',
      updatedInput: { url: 'https://example.com/', prompt: 'Read' },
    });
    expect(await ask('http://127.0.0.1/')).toEqual({
      behavior: 'deny',
      message: 'Not a public page.',
    });
    expect(await ask(undefined)).toMatchObject({ behavior: 'deny' });
  });

  it('answers the hook about a page the same way, and never allows another tool', async () => {
    const hook = (tool_name: string, url: string) =>
      answerClaudeWebFetch(
        {
          request: {
            subtype: 'hook_callback',
            callback_id: 'web-fetch',
            input: { hook_event_name: 'PreToolUse', tool_name, tool_input: { url } },
          },
        },
        refusalOf,
      );
    const decision = (permissionDecision: string) => ({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision },
    });

    expect(await hook('WebFetch', 'https://example.com/')).toEqual(decision('allow'));
    expect(await hook('WebFetch', 'http://127.0.0.1/')).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: 'deny',
        permissionDecisionReason: 'Not a public page.',
      },
    });
    expect(await hook('Bash', 'https://example.com/')).toMatchObject(decision('deny'));
  });

  it('leaves every other request to the permissions of the Turn', () => {
    for (const request of [
      { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'curl example.com' } },
      { subtype: 'can_use_tool', tool_name: 'webfetch', input: {} },
      { subtype: 'hook_callback', callback_id: 'other', input: {} },
      { subtype: 'mcp_message' },
    ]) {
      expect(answerClaudeWebFetch({ request }, refusalOf)).toBeUndefined();
    }
  });
});
