import { McpQuestionTransportLimits } from '../../interactions/mcp/limits';
import { createLoopbackListener } from '../../interactions/mcp/loopback';
import { handleArtifactRequest } from '../../turn-artifacts/http';
import type { TurnArtifacts } from '../../turn-artifacts/port';
import { artifactServerName, artifactToolNames } from '../../turn-artifacts/tools';
import { rpcObject, type RpcMessage } from './rpc';

const path = '/artifacts';
const tokenVariable = 'NEVO_ARTIFACTS_TOKEN';

/** What the Codex process of a Turn needs to reach the artifact tools. */
export interface CodexArtifactLaunch {
  /** The value of Codex's `mcp_servers` setting: this one server with exactly its tools. */
  readonly servers: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly secrets: readonly string[];
}

/**
 * Serves the artifact tools to one Codex process. The app-server calls them itself, outside the
 * sandbox of the agent's commands, so they work without network access and in Plan.
 */
export async function createCodexArtifactChannel(options: {
  port: TurnArtifacts;
  /** Whether the Turn was dispatched and still runs; before and after that no tool answers. */
  admitted: () => boolean;
  onError: (error: unknown) => void;
}) {
  const listener = createLoopbackListener({
    paths: { [path]: McpQuestionTransportLimits.contentRequestBytes },
    handle: (_path, envelope, request, response) =>
      handleArtifactRequest(options.port, options.admitted, envelope, request, response),
    onError: options.onError,
  });
  await listener.listen();
  const settings = [
    'url=' + JSON.stringify(listener.endpoint.baseUrl + path),
    'bearer_token_env_var=' + JSON.stringify(tokenVariable),
    'enabled_tools=' + JSON.stringify(artifactToolNames),
    // They change nothing in the project, so no mode asks before a call.
    'default_tools_approval_mode="approve"',
  ];
  const launch: CodexArtifactLaunch = {
    servers: '{' + JSON.stringify(artifactServerName) + '={' + settings.join(',') + '}}',
    environment: { [tokenVariable]: listener.token },
    secrets: [listener.token],
  };

  return { launch, close: () => listener.close() };
}

/**
 * Whether Codex asks before it calls an artifact tool. It is configured not to; the server offers
 * only these tools and never asks for input itself, so such a request means exactly them.
 */
export function asksForArtifactTool({ method, params }: RpcMessage): boolean {
  return (
    method === 'mcpServer/elicitation/request' &&
    params.serverName === artifactServerName &&
    params.mode === 'form' &&
    params._meta != null &&
    rpcObject(params._meta).codex_approval_kind === 'mcp_tool_call'
  );
}
