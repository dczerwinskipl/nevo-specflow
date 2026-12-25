import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  isJSONRPCNotification,
  isJSONRPCRequest,
  type JSONRPCMessage,
} from '@modelcontextprotocol/sdk/types.js';

import type { TurnArtifacts } from '../../turn-artifacts/port';
import { createArtifactToolServer } from '../../turn-artifacts/server';
import { artifactServerName } from '../../turn-artifacts/tools';
import { ClaudeProtocolError, object } from './protocol';

/**
 * The MCP message to the artifact server a control request of Claude carries. Any other server is
 * not SpecFlow's: the request stays an unknown one and is refused.
 */
export function claudeArtifactMessage(
  frame: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (frame.type !== 'control_request') {
    return undefined;
  }

  const request = object(frame.request);

  return request.subtype === 'mcp_message' && request.server_name === artifactServerName
    ? object(request.message)
    : undefined;
}

/**
 * Carries the artifact tools over Claude's own control protocol (an MCP server of type `sdk`): no
 * port, no credential and no process. The reader of Claude's output sends one message at a time.
 */
export async function createClaudeArtifactChannel(port: TurnArtifacts) {
  const [claude, served] = InMemoryTransport.createLinkedPair();
  const server = createArtifactToolServer(port);
  let answered: ((message: JSONRPCMessage) => void) | undefined;
  claude.onmessage = (message) => answered?.(message);
  await server.connect(served);
  await claude.start();

  return {
    /** The payload that answers the control request; a notification gets an empty one. */
    async answer(message: unknown): Promise<{ readonly mcp_response: JSONRPCMessage }> {
      if (isJSONRPCNotification(message)) {
        await claude.send(message);

        return { mcp_response: { jsonrpc: '2.0', id: 0, result: {} } };
      }

      if (!isJSONRPCRequest(message)) {
        throw new ClaudeProtocolError('It sent an artifact message that is not a request.');
      }

      const answer = new Promise<JSONRPCMessage>((resolve) => (answered = resolve));
      await claude.send(message);

      return { mcp_response: await answer };
    },
    close: () => server.close(),
  };
}
