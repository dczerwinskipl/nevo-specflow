import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLAN_FINISH_REFUSED } from '../driver';
import { prepareAntigravityPermission } from './permissions';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function fixture() {
  // Match installation discovery's physical workspace, including macOS /var aliases.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-hook-policy-')));
  directories.push(root);
  const workspace = join(root, 'workspace');
  const outside = join(root, 'outside');
  await mkdir(workspace);
  await mkdir(outside);
  const context = {
    nativeSessionId: 'native-controlled',
    workspace,
    nativeTools: [
      'view_file',
      'list_dir',
      'find_by_name',
      'grep_search',
      'write_to_file',
      'replace_file_content',
      'multi_replace_file_content',
      'run_command',
      'call_mcp_tool',
    ],
    writable: true,
    commandsAllowed: true,
  };
  const hook = (name: string, args: object) => ({
    conversationId: context.nativeSessionId,
    workspacePaths: [workspace],
    stepIdx: 1,
    toolCall: { name, args },
  });

  return { root, workspace, outside, context, hook };
}

describe('native Antigravity hook policy', () => {
  it('does not grant a supported handler if the invocation did not declare its tool', async () => {
    const f = await fixture();
    await expect(
      prepareAntigravityPermission(
        f.hook('write_to_file', { TargetFile: join(f.workspace, 'a'), CodeContent: 'x' }),
        { ...f.context, nativeTools: ['view_file'] },
      ),
    ).rejects.toThrow('not declared');
  });
  it('admits the installed native read schema with metadata and content offset', async () => {
    const f = await fixture();
    const result = await prepareAntigravityPermission(
      f.hook('view_file', {
        AbsolutePath: join(f.workspace, 'file.txt'),
        ContentOffset: 0,
        StartLine: 1,
        EndLine: 10,
        toolSummary: 'Read the requested file',
        toolAction: 'read',
      }),
      f.context,
    );
    expect(result.decision).toEqual({ decision: 'allow' });
    await result.revalidate();
    await expect(
      prepareAntigravityPermission(
        f.hook('view_file', {
          AbsolutePath: join(f.outside, 'file.txt'),
          toolSummary: 'Read',
          toolAction: 'read',
        }),
        f.context,
      ),
    ).rejects.toThrow();
  });

  it('refuses every file change of a Plan Turn and says why, and still asks about a command', async () => {
    const f = await fixture();
    const planning = { ...f.context, planning: true };
    const target = join(f.workspace, 'new.txt');
    for (const call of [
      f.hook('write_to_file', { TargetFile: target, CodeContent: 'x' }),
      f.hook('write_file', { Path: target, Content: 'x' }),
      f.hook('edit_file', { Path: target, Target: 'a', Replacement: 'b' }),
      f.hook('replace_file_content', {
        TargetFile: target,
        TargetContent: 'a',
        ReplacementContent: 'b',
      }),
      f.hook('multi_replace_file_content', {
        TargetFile: target,
        ReplacementChunks: [{ TargetContent: 'a', ReplacementContent: 'b' }],
      }),
    ]) {
      expect((await prepareAntigravityPermission(call, f.context)).fileAccess).toBeDefined();
      const refused = await prepareAntigravityPermission(call, planning);
      expect(refused.decision).toEqual({
        decision: 'deny',
        reason: expect.stringContaining('Write the plan in your answer') as string,
      });
      expect(refused.fileAccess).toBeUndefined();
    }

    const read = f.hook('view_file', { AbsolutePath: target });
    expect((await prepareAntigravityPermission(read, planning)).decision).toEqual({
      decision: 'allow',
    });
    const command = f.hook('run_command', {
      CommandLine: 'git status',
      Cwd: f.workspace,
      WaitMsBeforeAsync: 1000,
      toolSummary: 'Status',
    });
    expect((await prepareAntigravityPermission(command, planning)).interaction).toMatchObject({
      kind: 'permission',
      action: { command: 'git status' },
    });
  });

  it.each<[string, boolean]>([
    ['nevo-specflow workflow finish S --step a --attempt 1 --feedback "100% done"', true],
    ['cd D:\\w; nevo-specflow workflow finish S', true],
    ['& "C:\\Program Files\\nodejs\\nevo-specflow.cmd" workflow finish S', true],
    ['node packages/specflow/dist/bin.js workflow finish S', true],
    ['powershell -c "nevo-specflow workflow  finish S"', true],
    ["nevo-specflow 'workflow' 'finish' S", true],
    ['nevo-specflow workflow findings list S', false],
    ['nevo-specflow docs find workflow finish', false],
    ['git commit -m "finish"', false],
  ])('refuses the finish of a step in Plan without a question: %s', async (command, refused) => {
    const f = await fixture();
    const call = f.hook('run_command', {
      CommandLine: command,
      Cwd: f.workspace,
      WaitMsBeforeAsync: 1000,
      toolSummary: 'Run',
    });
    const planned = await prepareAntigravityPermission(call, { ...f.context, planning: true });
    expect(planned.interaction === undefined).toBe(refused);
    expect(planned.decision).toEqual(
      refused ? { decision: 'deny', reason: PLAN_FINISH_REFUSED } : { decision: 'allow' },
    );
    expect((await prepareAntigravityPermission(call, f.context)).interaction).toBeDefined();
  });

  it.each([{ writable: true }, { writable: false }, { writable: true, unrestricted: true }])(
    'allows the search of Google, opens no page from this computer, and says why ($writable, $unrestricted)',
    async (mode) => {
      const f = await fixture();
      const context = {
        ...f.context,
        ...mode,
        nativeTools: [...f.context.nativeTools, 'search_web', 'read_url_content'],
      };
      const search = f.hook('search_web', { query: 'Node.js LTS', toolSummary: 'Search' });
      const page = f.hook('read_url_content', { Url: 'https://example.com/' });
      const decided = async (request: object, webAllowed?: boolean) => {
        const { decision, interaction } = await prepareAntigravityPermission(request, {
          ...context,
          ...(webAllowed === undefined ? {} : { webAllowed }),
        });
        expect(interaction).toBeUndefined();

        return decision;
      };

      expect(await decided(search, true)).toEqual({ decision: 'allow' });
      expect(await decided(page, true)).toEqual({
        decision: 'deny',
        reason: expect.stringContaining('Use search_web') as string,
      });
      for (const off of [false, undefined]) {
        for (const request of [search, page]) {
          expect(await decided(request, off)).toEqual({
            decision: 'deny',
            reason: expect.stringContaining('switched off') as string,
          });
        }
      }

      for (const args of [{}, { query: 1 }, { query: 'a', url: 'http://127.0.0.1/' }]) {
        await expect(decided(f.hook('search_web', args), true)).rejects.toThrow();
      }
    },
  );

  it('allows exactly the artifact tools, and reading their descriptions, only when offered', async () => {
    const f = await fixture();
    const toolDescriptions = join(f.outside, 'mcp');
    const offered = { ...f.context, artifactsEnabled: true, toolDescriptions };
    const call = (ToolName: string, ServerName = 'specflow-artifacts') =>
      f.hook('call_mcp_tool', { ServerName, ToolName, Arguments: { title: 'Flow' } });
    const written = (file: string) =>
      f.hook('view_file', { AbsolutePath: join(toolDescriptions, 'specflow-artifacts', file) });
    for (const tool of ['publish_artifact', 'list_artifacts', 'read_artifact', 'view_artifact']) {
      for (const request of [call(tool), written(tool + '.json'), written('instructions.md')]) {
        const allowed = await prepareAntigravityPermission(request, offered);
        expect(allowed.decision).toEqual({ decision: 'allow' });
        expect(allowed.interaction).toBeUndefined();
        await expect(
          prepareAntigravityPermission(request, { ...offered, artifactsEnabled: false }),
        ).rejects.toThrow();
      }
    }

    for (const request of [
      call('delete_artifact'),
      call('publish_artifact', 'external'),
      written('other.json'),
      written('../../secret.json'),
      f.hook('write_to_file', {
        TargetFile: join(toolDescriptions, 'specflow-artifacts', 'publish_artifact.json'),
        CodeContent: 'x',
      }),
    ]) {
      await expect(prepareAntigravityPermission(request, offered)).rejects.toThrow();
    }
  });

  it('allows reading the pictures its tools returned in this conversation, and nothing beside them', async () => {
    const f = await fixture();
    const conversations = join(f.outside, 'brain');
    const context = { ...f.context, artifactsEnabled: true, conversations };
    const own = join(conversations, f.context.nativeSessionId, '.system_generated', 'steps', '7');
    await mkdir(own, { recursive: true });
    await writeFile(join(own, 'media_0.jpg'), 'picture');
    const read = (Path: string, more: object = { ImageOptions: { MediaResolution: 'high' } }) =>
      f.hook('read_file', { Path, ...more });
    for (const request of [
      read(join(own, 'media_0.jpg')),
      f.hook('view_file', { AbsolutePath: join(own, 'media_1.png').replaceAll('\\', '/') }),
    ]) {
      const allowed = await prepareAntigravityPermission(request, context);
      expect(allowed.decision).toEqual({ decision: 'allow' });
      expect(allowed.fileAccess).toBeUndefined();
      await allowed.revalidate();
      await expect(
        prepareAntigravityPermission(request, { ...context, artifactsEnabled: false }),
      ).rejects.toThrow();
    }

    const linked = join(conversations, f.context.nativeSessionId, '.system_generated/steps/8');
    await symlink(f.outside, linked, 'junction');
    for (const request of [
      read(join(own, 'output.txt')),
      read(join(own, 'media_0.txt')),
      read(join(own, '..', 'media_0.png')),
      read(join(own, '..', '..', '..', '..', 'other', '.system_generated/steps/7/media_0.png')),
      read(join(linked, 'media_0.png')),
      read(join(own, 'media_0.jpg'), { ImageOptions: { MediaResolution: 'high', Path: 'x' } }),
      read(join(own, 'media_0.jpg'), { ImageOptions: { MediaResolution: '../x' } }),
      f.hook('list_dir', { DirectoryPath: join(own, 'media_0.jpg') }),
      f.hook('write_file', { Path: join(own, 'media_0.jpg'), Content: 'x' }),
    ]) {
      await expect(prepareAntigravityPermission(request, context)).rejects.toThrow();
    }
  });

  it('allows only the exact Runtime question MCP tool without duplicating canonical admission', async () => {
    const f = await fixture();
    const args = {
      Arguments: { question: 'Controlled question' },
      ServerName: 'specflow-interactions',
      ToolName: 'ask_user',
      toolAction: 'ask',
      toolSummary: 'Controlled question',
    };
    const result = await prepareAntigravityPermission(f.hook('call_mcp_tool', args), f.context);
    expect(result.decision).toEqual({ decision: 'allow' });
    expect(result.interaction).toBeUndefined();
    await result.revalidate();
    for (const changes of [
      { ServerName: 'external' },
      { ToolName: 'other' },
      { toolAction: 123 },
      { toolSummary: 123 },
      { unknown: true },
      { Arguments: { question: '' } },
    ]) {
      const changed = { ...args, ...changes };

      await expect(
        prepareAntigravityPermission(f.hook('call_mcp_tool', changed), f.context),
      ).rejects.toThrow();
    }

    for (const name of [
      'list_resources',
      'read_resource',
      'mcp__specflow-interactions__ask_user',
    ]) {
      await expect(prepareAntigravityPermission(f.hook(name, args), f.context)).rejects.toThrow();
    }
  });

  it('defers known in-root file operations to native Agent policy without creating a permission', async () => {
    const f = await fixture();
    const result = await prepareAntigravityPermission(
      f.hook('write_to_file', {
        TargetFile: join(f.workspace, 'new', 'file.txt'),
        Overwrite: true,
        CodeContent: 'controlled',
        Description: 'controlled',
        toolSummary: 'controlled',
        toolAction: 'write',
      }),
      f.context,
    );
    expect(result.decision).toEqual({ decision: 'allow' });
    expect(result.interaction).toBeUndefined();
  });

  it('requires a canonical single-operation interaction for an exact command and cwd', async () => {
    const f = await fixture();
    const cwd = join(f.workspace, 'src', 'tools');
    await mkdir(cwd, { recursive: true });
    const args = {
      CommandLine: 'echo controlled',
      Cwd: cwd,
      WaitMsBeforeAsync: 5000,
      toolSummary: 'Controlled fixture',
      toolAction: 'execute',
    };
    const result = await prepareAntigravityPermission(f.hook('run_command', args), f.context);
    expect(result.interaction?.kind).toBe('permission');
    expect(result.interaction?.action).toEqual({
      operation: 'command',
      command: 'echo controlled',
      cwd: 'src/tools',
      authority: 'host-execution',
      approval: 'once',
    });
    expect(result.interaction?.actionSummary).toBe(
      'Directory: src/tools\nCommand:\necho controlled',
    );
    expect(JSON.stringify(result.interaction)).not.toContain(f.workspace);
    expect(JSON.stringify(result.interaction)).not.toMatch(/CommandLine|Cwd|toolSummary|WaitMs/);
    await result.revalidate();
  });

  it('denies commands without the independently proven execution prerequisite', async () => {
    const f = await fixture();
    await expect(
      prepareAntigravityPermission(
        f.hook('run_command', {
          CommandLine: 'echo controlled',
          Cwd: f.workspace,
          WaitMsBeforeAsync: 5000,
          toolSummary: 'Controlled fixture',
          toolAction: 'execute',
        }),
        { ...f.context, commandsAllowed: undefined },
      ),
    ).rejects.toThrow();
  });

  it('denies writes that would introduce workspace hooks, MCP servers or executable plugins mid-invocation', async () => {
    const f = await fixture();
    for (const suffix of [
      'hooks.json',
      'mcp_config.json',
      'plugins/plugin.json',
      'sidecars/sidecar.json',
      'projects/project.json',
    ]) {
      await expect(
        prepareAntigravityPermission(
          f.hook('write_to_file', {
            TargetFile: join(f.workspace, '.agents', suffix),
            CodeContent: '{}',
          }),
          f.context,
        ),
      ).rejects.toThrow('active execution configuration');
    }
  });

  it.skipIf(process.platform !== 'win32')(
    'rejects NTFS aliases and alternate streams before native file mutation',
    async () => {
      const f = await fixture();
      for (const suffix of [
        '.agents./hooks.json',
        '.agents /hooks.json',
        '.agents/hooks.json::$DATA',
      ]) {
        await expect(
          prepareAntigravityPermission(
            f.hook('write_to_file', { TargetFile: join(f.workspace, suffix) }),
            f.context,
          ),
        ).rejects.toThrow();
      }
    },
  );

  it('rejects outside, symlink escape, uncorrelated, readonly and unknown execution', async () => {
    const f = await fixture();
    const link = join(f.workspace, 'link');
    await symlink(f.outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    for (const input of [
      f.hook('write_to_file', { TargetFile: join(f.outside, 'file') }),
      f.hook('write_to_file', { TargetFile: join(link, 'file') }),
      f.hook('manage_task', { Action: 'send_input', TaskId: 'unowned' }),
      f.hook('schedule', { Prompt: 'controlled' }),
      { ...f.hook('list_dir', { DirectoryPath: f.workspace }), conversationId: 'other' },
    ]) {
      await expect(prepareAntigravityPermission(input, f.context)).rejects.toThrow();
    }

    await expect(
      prepareAntigravityPermission(
        f.hook('write_to_file', { TargetFile: join(f.workspace, 'file') }),
        { ...f.context, writable: false },
      ),
    ).rejects.toThrow();
  });

  it('rejects dangling links instead of treating their external destination as an absent in-root file', async () => {
    const f = await fixture();
    const target = join(f.workspace, 'dangling-directory');
    await symlink(
      join(f.outside, 'absent-directory'),
      target,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await expect(
      prepareAntigravityPermission(
        f.hook('write_to_file', {
          TargetFile: join(target, 'file.txt'),
          CodeContent: 'controlled',
        }),
        f.context,
      ),
    ).rejects.toThrow('symbolic link');
  });

  it('rejects persistent, terminal reuse, unbounded and unknown command arguments', async () => {
    const f = await fixture();
    const args = {
      CommandLine: 'echo controlled',
      Cwd: f.workspace,
      WaitMsBeforeAsync: 5000,
      toolSummary: 'Controlled fixture',
      toolAction: 'execute',
    };
    for (const changed of [
      { RunPersistent: true },
      { RequestedTerminalID: 'old-terminal' },
      { BypassSandbox: true },
      { BypassSandbox: 'false' },
      { IsDaemon: true },
      { WaitMsBeforeAsync: 0 },
      { WaitMsBeforeAsync: 30_001 },
      { WaitMsBeforeAsync: Number.MAX_SAFE_INTEGER },
      { Background: true },
    ]) {
      await expect(
        prepareAntigravityPermission(f.hook('run_command', { ...args, ...changed }), f.context),
      ).rejects.toThrow();
    }
  });

  it('accepts explicit false flags in the installed native command schema', async () => {
    const f = await fixture();
    const result = await prepareAntigravityPermission(
      f.hook('run_command', {
        CommandLine: 'echo controlled',
        Cwd: f.workspace,
        WaitMsBeforeAsync: 5000,
        toolSummary: 'Controlled fixture',
        toolAction: 'execute',
        BypassSandbox: false,
        IsDaemon: false,
      }),
      f.context,
    );
    expect(result.interaction?.kind).toBe('permission');
  });

  it('admits Antigravity 1.5.25 file tool aliases (read_file, write_file, edit_file) with workspace confinement', async () => {
    const f = await fixture();
    const file = join(f.workspace, 'doc.md');
    const read = await prepareAntigravityPermission(
      f.hook('read_file', { Path: file, StartLine: 1, EndLine: 50, ByteOffset: 0 }),
      f.context,
    );
    expect(read.decision).toEqual({ decision: 'allow' });
    expect(read.fileAccess).toEqual({ path: file, create: false });

    const write = await prepareAntigravityPermission(
      f.hook('write_file', { Path: file, Content: '# Doc\n', Overwrite: true }),
      f.context,
    );
    expect(write.decision).toEqual({ decision: 'allow' });
    expect(write.fileAccess).toEqual({ path: file, create: true });

    const edit = await prepareAntigravityPermission(
      f.hook('edit_file', { Path: file, Target: '# Doc', Replacement: '# Updated' }),
      f.context,
    );
    expect(edit.decision).toEqual({ decision: 'allow' });
    expect(edit.fileAccess).toEqual({ path: file, create: false });

    // Rejects ArtifactMetadata, outside-workspace paths, .agents customization targets, and undeclared legacy counterparts.
    for (const bad of [
      f.hook('write_file', {
        Path: file,
        Content: 'x',
        ArtifactMetadata: { Summary: 'x', UserFacing: true, RequestFeedback: false },
      }),
      f.hook('read_file', { Path: join(f.outside, 'secret.txt') }),
      f.hook('write_file', { Path: join(f.workspace, '.agents', 'hooks.json'), Content: '{}' }),
      f.hook('edit_file', {
        Path: join(f.workspace, '.agents', 'mcp_config.json'),
        Target: '{}',
        Replacement: '{}',
      }),
    ]) {
      await expect(prepareAntigravityPermission(bad, f.context)).rejects.toThrow();
    }

    await expect(
      prepareAntigravityPermission(f.hook('read_file', { Path: file }), {
        ...f.context,
        nativeTools: ['write_to_file'],
      }),
    ).rejects.toThrow('not declared by initialization');
  });

  it('admits Antigravity 1.5.25 run_command without Cwd/toolAction and with bounded NotificationTimeoutSeconds', async () => {
    const f = await fixture();
    const result = await prepareAntigravityPermission(
      {
        ...f.hook('run_command', {
          CommandLine: 'nevo-specflow docs find persistence',
          WaitMsBeforeAsync: 10000,
          NotificationTimeoutSeconds: 30,
          toolSummary: 'Find persistence docs',
        }),
        cwd: f.workspace,
      },
      f.context,
    );
    expect(result.interaction).toMatchObject({
      kind: 'permission',
      action: {
        operation: 'command',
        command: 'nevo-specflow docs find persistence',
        cwd: '.',
      },
    });

    await expect(
      prepareAntigravityPermission(
        {
          ...f.hook('run_command', {
            CommandLine: 'echo bad',
            WaitMsBeforeAsync: 10000,
            toolSummary: 'Bad cwd',
          }),
          cwd: f.outside,
        },
        f.context,
      ),
    ).rejects.toThrow();
  });

  it('admits Antigravity 1.5.25 call_mcp_tool without toolAction or toolSummary', async () => {
    const f = await fixture();
    const askUser = await prepareAntigravityPermission(
      f.hook('call_mcp_tool', {
        ServerName: 'specflow-interactions',
        ToolName: 'ask_user',
        Arguments: { question: 'Proceed?' },
      }),
      f.context,
    );
    expect(askUser.decision).toEqual({ decision: 'allow' });

    const discovery = await prepareAntigravityPermission(
      f.hook('call_mcp_tool', {
        ServerName: 'specflow-discovery',
        ToolName: 'list_directory',
        Arguments: { path: '.' },
      }),
      { ...f.context, discoveryEnabled: true },
    );
    expect(discovery.decision).toEqual({ decision: 'allow' });

    await expect(
      prepareAntigravityPermission(
        f.hook('call_mcp_tool', {
          ServerName: 'specflow-interactions',
          ToolName: 'ask_user',
          Arguments: { question: 'Proceed?' },
          extraField: 'nope',
        }),
        f.context,
      ),
    ).rejects.toThrow('Native MCP inventory mismatch.');
  });

  it('allows commands without owner prompt and host files in unrestricted mode while preserving binding and config guard', async () => {
    const f = await fixture();
    const unrestricted = { ...f.context, unrestricted: true };

    const cmd = await prepareAntigravityPermission(
      f.hook('run_command', {
        CommandLine: 'dotnet test',
        WaitMsBeforeAsync: 5000,
        toolSummary: 'Run dotnet test',
        BypassSandbox: true,
      }),
      unrestricted,
    );
    expect(cmd.decision).toEqual({ decision: 'allow' });
    expect(cmd.interaction).toBeUndefined();

    await expect(
      prepareAntigravityPermission(
        f.hook('run_command', {
          CommandLine: 'dotnet test',
          WaitMsBeforeAsync: 5000,
          toolSummary: 'Run dotnet test',
          BypassSandbox: 'false',
        }),
        unrestricted,
      ),
    ).rejects.toThrow('Unsupported native background command.');

    const outsidePath = join(f.root, 'outside-host.txt');
    const outsideWrite = await prepareAntigravityPermission(
      f.hook('write_file', { Path: outsidePath, Content: 'hi', Overwrite: true }),
      unrestricted,
    );
    expect(outsideWrite.decision).toEqual({ decision: 'allow' });
    expect(outsideWrite.fileAccess).toBeUndefined();

    const listDir = await prepareAntigravityPermission(
      f.hook('list_dir', { DirectoryPath: f.workspace }),
      unrestricted,
    );
    expect(listDir.decision).toEqual({ decision: 'allow' });

    await expect(
      prepareAntigravityPermission(
        f.hook('write_file', {
          Path: join(f.workspace, '.agents', 'hooks.json'),
          Content: '{}',
          Overwrite: true,
        }),
        unrestricted,
      ),
    ).rejects.toThrow('Native tool cannot change active execution configuration.');

    await expect(
      prepareAntigravityPermission(
        {
          ...f.hook('run_command', {
            CommandLine: 'dir',
            WaitMsBeforeAsync: 1000,
            toolSummary: 'List',
          }),
          conversationId: 'wrong',
        },
        unrestricted,
      ),
    ).rejects.toThrow('Native hook operation binding mismatch.');
  });
});
