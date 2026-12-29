import { realpath, lstat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { validateDriverFact } from '../facts';
import { validateAntigravityToolArguments } from './tool-arguments';
import type { DriverFact } from '../../persistence/protocol';
import { PLAN_FINISH_REFUSED } from '../driver';
import { prepareMcpQuestion, McpQuestionEndpoint } from '../../interactions/mcp/questions';
import { artifactServerName, artifactTool, artifactToolNames } from '../../turn-artifacts/tools';
import { DiscoveryEndpoint, discoveryTool, parseDiscoveryRequest } from './discovery/contract';

const MAX_WAIT_BEFORE_ASYNC_MS = 30_000;

/** Native file tools the hook admits, with the argument naming their target path. */
export const antigravityFileTools: Readonly<Record<string, { path: string; writable: boolean }>> = {
  view_file: { path: 'AbsolutePath', writable: false },
  read_file: { path: 'Path', writable: false },
  list_dir: { path: 'DirectoryPath', writable: false },
  find_by_name: { path: 'SearchDirectory', writable: false },
  grep_search: { path: 'SearchPath', writable: false },
  write_to_file: { path: 'TargetFile', writable: true },
  write_file: { path: 'Path', writable: true },
  replace_file_content: { path: 'TargetFile', writable: true },
  multi_replace_file_content: { path: 'TargetFile', writable: true },
  edit_file: { path: 'Path', writable: true },
};

/**
 * Antigravity CLI >= 1.5.25 still lists the legacy file tool names in `init.tools` while newer
 * models (such as Gemini 4 Neon) invoke their modern aliases (`read_file`, `write_file`,
 * `edit_file`). Only these explicit pairs inherit initialization declaration.
 */
const nativeFileToolAliases: Readonly<Record<string, string>> = {
  read_file: 'view_file',
  write_file: 'write_to_file',
  edit_file: 'replace_file_content',
};

export interface AntigravityPermissionContext {
  nativeSessionId: string;
  nativeTools: readonly string[];
  workspace: string;
  writable: boolean;
  unrestricted?: boolean;
  /**
   * A Plan Turn: file changes and the finish of a step are refused, and only the reads of the allowlist
   * run without the owner. A command the owner approves can still change files.
   */
  planning?: boolean;
  commandsAllowed?: boolean;
  discoveryEnabled?: boolean;
  /** The Turn has artifacts: exactly their tools are allowed, and the pictures they returned. */
  artifactsEnabled?: boolean;
  /** The Turn may use the web, which is Google's search here. */
  webAllowed?: boolean;
  /**
   * Where Antigravity writes the description of each MCP tool, in the private profile. An agent is
   * told to read it before its first call; only those of the tools allowed here are readable.
   */
  toolDescriptions?: string;
  /**
   * Where Antigravity keeps its conversations, in the private profile. It stores a picture that a tool
   * returned there and tells the agent the path instead of showing it.
   */
  conversations?: string;
}
export interface NativeHookDecision {
  decision: 'allow' | 'deny' | 'auto_approve';
  overwrite?: { Overwrite: true };
  /** Why a call is denied, for the agent. */
  reason?: string;
}

/**
 * The web tools of Antigravity. `search_web` runs at Google. `read_url_content` opens the page from
 * this computer, and SpecFlow does not see where a redirect of it leads: never allowed.
 */
const webTools = ['search_web', 'read_url_content'] as const;
const WEB_OFF = 'The web is switched off for this Turn in SpecFlow. Go on without it.';
const SEARCH_ONLY =
  'SpecFlow opens no web pages in Antigravity, because it cannot check where they lead. Use search_web.';

/**
 * In `--mode plan` the CLI asks a person before each file change and, with nobody to ask, refuses it
 * after the hook allowed it. The hook would keep the file reserved for a change that never comes.
 */
const PLAN_ONLY =
  'File changes are off in Plan mode. Write the plan in your answer instead of a file.';

/**
 * A command that runs `workflow finish`, under any path of the CLI. It only spares the owner a question
 * about a command that cannot succeed: the agent broker refuses the finish of a Plan Turn however it
 * is written.
 */
const FINISHES_STEP =
  /(?:nevo-specflow|bin\.js)(?:\.\w+)?["']?\s+["']?workflow["']?\s+["']?finish(?![\w-])/iu;

type Permission = Extract<DriverFact, { kind: 'interaction' }>['interaction'] & {
  kind: 'permission';
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid native hook input.');
  }

  return value as Record<string, unknown>;
}

/** Hook metadata correlates to the Runtime-owned operation, never caller-selected Session IDs. */
export function validateAntigravityHookBinding(
  input: unknown,
  context: AntigravityPermissionContext,
) {
  const body = record(input);
  if (
    body.conversationId !== context.nativeSessionId ||
    !Array.isArray(body.workspacePaths) ||
    body.workspacePaths.length !== 1 ||
    typeof body.workspacePaths[0] !== 'string' ||
    !isAbsolute(body.workspacePaths[0]) ||
    relative(resolve(body.workspacePaths[0]), resolve(context.workspace)) !== ''
  ) {
    throw new Error('Native hook operation binding mismatch.');
  }

  return body;
}

function inside(root: string, path: string) {
  const suffix = relative(root, path);

  return (
    suffix === '' || (!isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep))
  );
}

function executionConfiguration(root: string, target: string) {
  const parts = relative(root, target).split(sep);
  const normalize = (value: string | undefined) =>
    process.platform === 'win32' ? value?.toLowerCase() : value;

  return (
    normalize(parts[0]) === '.agents' &&
    ['hooks.json', 'mcp_config.json', 'plugins', 'sidecars', 'projects'].includes(
      normalize(parts[1]) ?? '',
    )
  );
}

/** Whether `target` is what the CLI wrote about a SpecFlow tool this Turn may call, or its server. */
function describesTool(context: AntigravityPermissionContext, target: unknown): boolean {
  const directory = context.toolDescriptions;
  if (!directory || typeof target !== 'string' || !isAbsolute(target)) {
    return false;
  }

  const servers: Record<string, readonly string[]> = {
    [McpQuestionEndpoint.serverName]: [McpQuestionEndpoint.toolName],
    ...(context.discoveryEnabled
      ? { [DiscoveryEndpoint.serverName]: DiscoveryEndpoint.tools }
      : {}),
    ...(context.artifactsEnabled ? { [artifactServerName]: artifactToolNames } : {}),
  };

  return Object.entries(servers).some(([server, tools]) =>
    ['instructions.md', ...tools.map((tool) => tool + '.json')].some(
      (file) => relative(join(directory, server, file), target) === '',
    ),
  );
}

const RETURNED_PICTURE =
  /^\.system_generated[\\/]steps[\\/]\d{1,6}[\\/]media_\d{1,3}\.(?:png|jpe?g|gif|webp)$/iu;

/** The conversation's own directory when `target` is a picture a tool returned in it. */
function returnedPictures(
  context: AntigravityPermissionContext,
  target: unknown,
): string | undefined {
  if (
    !context.artifactsEnabled ||
    !context.conversations ||
    typeof target !== 'string' ||
    !isAbsolute(target)
  ) {
    return undefined;
  }

  const conversation = join(context.conversations, context.nativeSessionId);

  return RETURNED_PICTURE.test(relative(conversation, target)) ? conversation : undefined;
}

async function physicalInRoot(
  workspace: string,
  target: unknown,
  directory = false,
  writable = false,
) {
  if (typeof target !== 'string' || !isAbsolute(target) || target.includes('\0')) {
    throw new Error('Native tool requires an absolute workspace path.');
  }

  if (
    process.platform === 'win32' &&
    relative(workspace, resolve(target))
      .split(sep)
      .some((part) => /[ .]$|:/.test(part))
  ) {
    // NTFS alternate streams and Win32 trailing-dot/space aliases must not
    // bypass the physical target and active-configuration path checks.
    throw new Error('Unsupported native Windows path alias.');
  }

  const root = await realpath(workspace);
  if (!inside(root, resolve(target))) {
    throw new Error('Native tool target is outside the workspace.');
  }

  let existing = resolve(target);
  for (;;) {
    try {
      // realpath reports ENOENT for a dangling link. Do not mistake that for a
      // safely absent file and ascend past a link that a native write follows.
      if ((await lstat(existing)).isSymbolicLink()) {
        throw new Error('Native tool target traverses a symbolic link.');
      }

      const physical = await realpath(existing);
      if (!inside(root, physical)) {
        throw new Error('Native tool target escapes the workspace.');
      }

      if (
        writable &&
        executionConfiguration(root, resolve(physical, relative(existing, resolve(target))))
      ) {
        throw new Error('Native tool cannot change active execution configuration.');
      }

      if (directory && !(await lstat(existing)).isDirectory()) {
        throw new Error('Native command directory unavailable.');
      }

      return;
    } catch (error) {
      if (
        directory ||
        !error ||
        typeof error !== 'object' ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      ) {
        throw error;
      }

      const parent = dirname(existing);
      if (parent === existing) {
        throw new Error('Native tool target unavailable.', { cause: error });
      }

      existing = parent;
    }
  }
}

export async function prepareAntigravityPermission(
  input: unknown,
  context: AntigravityPermissionContext,
): Promise<{
  step: number;
  decision: NativeHookDecision;
  interaction?: Permission;
  fileAccess?: { path: string; create: boolean };
  revalidate(): Promise<void>;
}> {
  const body = validateAntigravityHookBinding(input, context);
  if (!Number.isSafeInteger(body.stepIdx) || (body.stepIdx as number) < 0) {
    throw new Error('Invalid native tool step.');
  }

  const tool = record(body.toolCall);
  const declaredByInit =
    typeof tool.name === 'string' &&
    (context.nativeTools.includes(tool.name) ||
      (Object.hasOwn(nativeFileToolAliases, tool.name) &&
        context.nativeTools.includes(nativeFileToolAliases[tool.name]!)));
  if (!declaredByInit) {
    throw new Error('Native tool was not declared by initialization.');
  }

  const args = record(tool.args);
  const fields = Object.keys(args);
  const step = body.stepIdx as number;
  if (tool.name === 'call_mcp_tool') {
    const allowed = ['Arguments', 'ServerName', 'ToolName', 'toolAction', 'toolSummary'];
    if (
      !fields.every((key) => allowed.includes(key)) ||
      typeof args.ServerName !== 'string' ||
      typeof args.ToolName !== 'string' ||
      (args.toolAction !== undefined && typeof args.toolAction !== 'string') ||
      (args.toolSummary !== undefined && typeof args.toolSummary !== 'string')
    ) {
      throw new Error('Native MCP inventory mismatch.');
    }

    // Validation only: canonical admission remains in the authenticated MCP call.
    if (
      args.ServerName === McpQuestionEndpoint.serverName &&
      args.ToolName === McpQuestionEndpoint.toolName
    ) {
      prepareMcpQuestion(args.Arguments);
    } else if (
      context.discoveryEnabled &&
      args.ServerName === DiscoveryEndpoint.serverName &&
      discoveryTool(args.ToolName)
    ) {
      parseDiscoveryRequest(args.ToolName, args.Arguments);
    } else if (!context.artifactsEnabled || !artifactTool(args.ServerName, args.ToolName)) {
      // The input of an artifact tool is checked behind its port, which tells the agent why.
      throw new Error('Native MCP inventory mismatch.');
    }

    return { step, decision: { decision: 'allow' }, revalidate: () => Promise.resolve() };
  }

  if (webTools.some((name) => name === tool.name)) {
    const reason = !context.webAllowed
      ? WEB_OFF
      : tool.name === 'read_url_content'
        ? SEARCH_ONLY
        : undefined;
    if (reason === undefined) {
      validateAntigravityToolArguments('search_web', args);
    }

    return {
      step,
      decision: reason === undefined ? { decision: 'allow' } : { decision: 'deny', reason },
      revalidate: () => Promise.resolve(),
    };
  }

  const name = typeof tool.name === 'string' ? tool.name : '';
  const file = Object.hasOwn(antigravityFileTools, name) ? antigravityFileTools[name] : undefined;
  if (file?.writable && context.planning) {
    return {
      step,
      decision: { decision: 'deny', reason: PLAN_ONLY },
      revalidate: () => Promise.resolve(),
    };
  }

  if (
    tool.name === 'run_command' &&
    context.planning &&
    typeof args.CommandLine === 'string' &&
    FINISHES_STEP.test(args.CommandLine)
  ) {
    return {
      step,
      decision: { decision: 'deny', reason: PLAN_FINISH_REFUSED },
      revalidate: () => Promise.resolve(),
    };
  }

  let target: unknown;
  let directory = false;
  let writable = false;
  let interaction: Permission | undefined;
  if (file && (!file.writable || context.writable)) {
    validateAntigravityToolArguments(name, args);
    target = args[file.path];
    const reads = name === 'read_file' || name === 'view_file';
    if (reads && describesTool(context, target)) {
      return { step, decision: { decision: 'allow' }, revalidate: () => Promise.resolve() };
    }

    const pictures = reads ? returnedPictures(context, target) : undefined;
    if (pictures !== undefined) {
      const picture = () => physicalInRoot(pictures, target);
      await picture();

      return { step, decision: { decision: 'allow' }, revalidate: picture };
    }

    if (!context.unrestricted && ['list_dir', 'find_by_name', 'grep_search'].includes(name)) {
      throw new Error('Recursive native inspection requires an approved command.');
    }

    writable = file.writable;
    if (file.writable && typeof target === 'string') {
      if (executionConfiguration(context.workspace, resolve(target))) {
        throw new Error('Native tool cannot change active execution configuration.');
      }
    }
  } else if (
    tool.name === 'run_command' &&
    context.writable &&
    context.commandsAllowed === true &&
    fields.every((key) =>
      [
        'CommandLine',
        'Cwd',
        'WaitMsBeforeAsync',
        'NotificationTimeoutSeconds',
        'toolSummary',
        'toolAction',
        'BypassSandbox',
        'IsDaemon',
      ].includes(key),
    )
  ) {
    if (
      typeof args.CommandLine !== 'string' ||
      (args.Cwd !== undefined && typeof args.Cwd !== 'string') ||
      (args.Cwd === undefined &&
        !context.unrestricted &&
        body.cwd !== undefined &&
        (typeof body.cwd !== 'string' ||
          !isAbsolute(body.cwd) ||
          relative(resolve(body.cwd), resolve(context.workspace)) !== '')) ||
      !args.CommandLine.trim() ||
      Buffer.byteLength(args.CommandLine) > 7000 ||
      (args.BypassSandbox !== undefined &&
        (typeof args.BypassSandbox !== 'boolean' ||
          (!context.unrestricted && args.BypassSandbox))) ||
      (args.IsDaemon !== undefined && args.IsDaemon !== false) ||
      typeof args.toolSummary !== 'string' ||
      (args.toolAction !== undefined && typeof args.toolAction !== 'string') ||
      typeof args.WaitMsBeforeAsync !== 'number' ||
      !Number.isSafeInteger(args.WaitMsBeforeAsync) ||
      args.WaitMsBeforeAsync < 1 ||
      args.WaitMsBeforeAsync > MAX_WAIT_BEFORE_ASYNC_MS ||
      (args.NotificationTimeoutSeconds !== undefined &&
        (typeof args.NotificationTimeoutSeconds !== 'number' ||
          !Number.isSafeInteger(args.NotificationTimeoutSeconds) ||
          args.NotificationTimeoutSeconds < 1 ||
          args.NotificationTimeoutSeconds > 3600))
    ) {
      throw new Error('Unsupported native background command.');
    }

    const commandCwd = typeof args.Cwd === 'string' ? args.Cwd : context.workspace;
    target = commandCwd;
    directory = true;
    if (!context.unrestricted) {
      const cwd = relative(context.workspace, commandCwd).split(sep).join('/') || '.';
      interaction = {
        kind: 'permission',
        prompt:
          'Allow this command once with your account permissions? It may modify files outside the workspace.',
        actionSummary: `Directory: ${cwd}\nCommand:\n${args.CommandLine}`,
        action: {
          operation: 'command',
          command: args.CommandLine,
          cwd,
          authority: 'host-execution',
          approval: 'once',
        },
      };
      validateDriverFact({ kind: 'interaction', key: 'validation', interaction });
    }
  } else {
    throw new Error('Native tool is unavailable through this execution adapter.');
  }

  const revalidate = async () => {
    if (context.unrestricted) {
      if (typeof target !== 'string' || !isAbsolute(target) || target.includes('\0')) {
        throw new Error('Native tool requires an absolute path.');
      }

      if (directory && !(await lstat(resolve(target))).isDirectory()) {
        throw new Error('Native command directory unavailable.');
      }

      return;
    }

    return physicalInRoot(context.workspace, target, directory, writable);
  };

  await revalidate();

  const workspaceRoot = await realpath(context.workspace).catch(() => resolve(context.workspace));
  const inWorkspace =
    typeof target === 'string' && isAbsolute(target) && inside(workspaceRoot, resolve(target));

  return {
    step,
    decision: { decision: 'allow' },
    ...(interaction ? { interaction } : {}),
    ...(file && typeof target === 'string' && (!context.unrestricted || inWorkspace)
      ? { fileAccess: { path: target, create: name === 'write_to_file' || name === 'write_file' } }
      : {}),
    revalidate,
  };
}
