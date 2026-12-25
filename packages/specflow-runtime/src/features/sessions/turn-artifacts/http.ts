import type { IncomingMessage, ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import type { TurnArtifacts } from './port';
import { createArtifactToolServer } from './server';

/**
 * Answers one MCP request to the artifact tools over HTTP, for a provider that takes no server in
 * its own protocol. The listener checked the credential and read the body. No state is kept between
 * requests, so a provider may connect again; `admitted` holds calls until its start was verified.
 */
export async function handleArtifactRequest(
  port: TurnArtifacts,
  admitted: () => boolean,
  envelope: Record<string, unknown>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (envelope.method === 'tools/call' && !admitted()) {
    response.writeHead(403);
    response.end();

    return;
  }

  const server = createArtifactToolServer(port);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  response.once('close', () => {
    void server.close().catch(() => undefined);
  });
  await server.connect(transport);
  await transport.handleRequest(request, response, envelope);
}
