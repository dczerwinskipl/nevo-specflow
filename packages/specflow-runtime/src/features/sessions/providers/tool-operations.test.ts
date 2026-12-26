import { describe, expect, it } from 'vitest';
import { nativeToolOperation } from './tool-operations';
import { claudeToolOperations } from './claude/protocol';
import { claudeAgentTools } from './claude/modes';
import { codexItemTypes, codexToolOperations } from './codex/protocol';
import { antigravityToolOperations } from './antigravity/protocol';
import { antigravityFileTools } from './antigravity/permissions';

describe('native tool operation classification', () => {
  it('pins each provider mapping to its own native tool identities', () => {
    expect(claudeToolOperations).toEqual({
      Read: 'read',
      Glob: 'search',
      Grep: 'search',
      Edit: 'edit',
      Write: 'write',
      Bash: 'command',
      WebSearch: 'web',
      WebFetch: 'web',
    });
    expect(codexToolOperations).toEqual({
      commandExecution: 'command',
      fileChange: 'edit',
      mcpToolCall: 'other',
      webSearch: 'web',
    });
    expect(antigravityToolOperations).toEqual({
      view_file: 'read',
      read_file: 'read',
      list_dir: 'list',
      find_by_name: 'search',
      grep_search: 'search',
      write_to_file: 'write',
      write_file: 'write',
      replace_file_content: 'edit',
      multi_replace_file_content: 'edit',
      edit_file: 'edit',
      run_command: 'command',
      search_web: 'web',
    });
  });
  it('maps every action-opening tool each adapter admits', () => {
    // AskUserQuestion is answered through an Interaction, not counted as a tool operation.
    for (const tool of claudeAgentTools.filter((name) => name !== 'AskUserQuestion')) {
      expect(claudeToolOperations).toHaveProperty(tool);
    }

    // Accepted Codex items that are not tool items open no ToolAction.
    const nonTool = [
      'userMessage',
      'agentMessage',
      'reasoning',
      'plan',
      'contextCompaction',
      'sleep',
    ];
    expect(codexItemTypes.filter((type) => !nonTool.includes(type))).toEqual(
      Object.keys(codexToolOperations),
    );

    // Admitted file tools and run_command; call_mcp_tool (the question bridge) stays `other`.
    for (const tool of [...Object.keys(antigravityFileTools), 'run_command']) {
      expect(antigravityToolOperations).toHaveProperty(tool);
    }

    expect(antigravityToolOperations).not.toHaveProperty('call_mcp_tool');
  });
  it('falls back to other for unlisted, differently cased or inherited identities', () => {
    for (const identity of ['AskUserQuestion', 'bash', 'run_tests', 'constructor', '__proto__']) {
      expect(nativeToolOperation(claudeToolOperations, identity)).toBe('other');
    }

    // No provider tool identifies a test run, so `test` is never inferred from a command.
    for (const table of [claudeToolOperations, codexToolOperations, antigravityToolOperations]) {
      expect(Object.values(table)).not.toContain('test');
    }
  });
});
