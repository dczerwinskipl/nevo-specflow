import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { artifactReference, type ArtifactVersion } from '@nevo/specflow-contracts/sessions';

import { SessionError } from '../errors';
import type { ArtifactContent, TurnArtifacts } from './port';
import {
  artifactServerName,
  artifactToolNames,
  artifactTools,
  type ArtifactToolName,
} from './tools';

/**
 * The largest image an agent gets back. A provider may repeat a tool result in one message, and in
 * base64 a larger one could pass the 1 MiB an adapter accepts, which ends the Turn.
 */
const RETURNED_IMAGE_BYTES = 256 * 1024;

type Content = CallToolResult['content'];
const text = (value: string): Content[number] => ({ type: 'text', text: value });

/** One line of facts: it alone goes to the transcript of a read (`artifactToolOutput`). */
const facts = (artifact: ArtifactVersion) =>
  JSON.stringify({
    id: artifact.artifactId,
    version: artifact.version,
    type: artifact.type,
    title: artifact.title,
    mediaType: artifact.mediaType,
    bytes: artifact.bytes,
  });

function contentOf({ artifact, data }: ArtifactContent): Content[number] {
  // Models read an SVG as text; it is no image format they take.
  if (artifact.type !== 'image' || artifact.mediaType === 'image/svg+xml') {
    return text(data.toString('utf8'));
  }

  return data.length > RETURNED_IMAGE_BYTES
    ? text('This image is too large to be read here (over 256 KiB).')
    : { type: 'image', data: data.toString('base64'), mimeType: artifact.mediaType };
}

async function call(port: TurnArtifacts, name: ArtifactToolName, input: unknown): Promise<Content> {
  switch (name) {
    case 'publish_artifact': {
      const artifact = await port.publish(input);

      return [
        text(
          `Published version ${String(artifact.version)}. Put this line into your final answer, on a line of its own:\n\n${artifactReference(artifact)}`,
        ),
      ];
    }

    case 'list_artifacts': {
      const artifacts = await port.list();

      return [text(artifacts.map(facts).join('\n') || 'There are no artifacts yet.')];
    }

    case 'read_artifact': {
      const read = await port.read(input);

      return [text(facts(read.artifact)), contentOf(read)];
    }
  }
}

/**
 * The MCP handler over a Turn's port. An adapter only connects it to its transport and closes it
 * with the Turn. A refusal is a tool error the agent reads and acts on; it never ends the Turn.
 */
export function createArtifactToolServer(port: TurnArtifacts): Server {
  const server = new Server(
    { name: artifactServerName, version: '1.0.0' },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: artifactTools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }): Promise<CallToolResult> => {
    const name = artifactToolNames.find((tool) => tool === params.name);
    if (!name) {
      throw new McpError(ErrorCode.InvalidParams, 'Unknown artifact tool.');
    }

    try {
      return { content: await call(port, name, params.arguments ?? {}) };
    } catch (error) {
      return {
        isError: true,
        content: [
          text(
            error instanceof SessionError
              ? error.message
              : 'SpecFlow could not do this with the artifact. Go on without it, and say so.',
          ),
        ],
      };
    }
  });

  return server;
}
