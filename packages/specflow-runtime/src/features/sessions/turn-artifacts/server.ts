import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import {
  artifactAddress,
  artifactReference,
  type ArtifactCredit,
  type ArtifactVersion,
} from '@nevo/specflow-contracts/sessions';

import { SessionError } from '../errors';
import type { ArtifactContent, PhotosOffered, TurnArtifacts } from './port';
import {
  artifactServerInstructions,
  artifactServerName,
  artifactTools,
  offeredArtifactTools,
  type ArtifactToolName,
} from './tools';

/**
 * The largest image an agent gets back. A provider may repeat a tool result in one message, and in
 * base64 a larger one could pass the 1 MiB an adapter accepts, which ends the Turn.
 */
const RETURNED_IMAGE_BYTES = 256 * 1024;
/**
 * The most text an agent gets back in one call. A provider bounds a tool result by its tokens; over
 * that Claude Code gives the agent the local path of a file instead of the text. This much passes
 * also when the text is as dense as random characters.
 */
const RETURNED_TEXT_BYTES = 48 * 1024;

type Content = CallToolResult['content'];
const text = (value: string): Content[number] => ({ type: 'text', text: value });

/** One line of facts: of a read and a look, it alone goes to the transcript (`artifactToolOutput`). */
const facts = (artifact: ArtifactVersion, seen?: Record<string, string | number>) =>
  JSON.stringify({
    id: artifact.artifactId,
    version: artifact.version,
    type: artifact.type,
    title: artifact.title,
    mediaType: artifact.mediaType,
    bytes: artifact.bytes,
    ...seen,
  });

/** One line of a list: what `artifactId` and `type` of a publication need, and the reference. */
const listed = (artifact: ArtifactVersion) =>
  `${artifact.artifactId}, version ${String(artifact.version)}, ${artifact.type}, ${artifact.mediaType}, ${String(artifact.bytes)} bytes: ${artifactReference(artifact)}`;

/** The last start of a character up to `at`, so a cut is never in the middle of one. */
function boundary(data: Buffer, at: number): number {
  let start = Math.min(at, data.length);
  while (start < data.length && (data[start]! & 0xc0) === 0x80) {
    start--;
  }

  return start;
}

function textOf(data: Buffer, offset: number): Content {
  if (offset === 0 && data.length <= RETURNED_TEXT_BYTES) {
    return [text(data.toString('utf8'))];
  }

  if (offset >= data.length) {
    throw new SessionError(
      'SESSION_INPUT_INVALID',
      `The text ends before this offset: it has ${String(data.length)} bytes.`,
    );
  }

  const start = boundary(data, offset);
  const end = boundary(data, start + RETURNED_TEXT_BYTES);

  return [
    text(
      `This is a part of the text: bytes ${String(start)} to ${String(end)} of ${String(data.length)}. ${
        end < data.length
          ? `Read the next part with offset ${String(end)} before you publish a corrected version. The user sees all of it.`
          : 'It is the last part.'
      }`,
    ),
    text(data.subarray(start, end).toString('utf8')),
  ];
}

function contentOf({ artifact, data, offset }: ArtifactContent): Content {
  // Models read an SVG as text; it is no image format they take.
  if (artifact.type !== 'image' || artifact.mediaType === 'image/svg+xml') {
    return textOf(data, offset);
  }

  return data.length > RETURNED_IMAGE_BYTES
    ? [text('This image is too large to be read here (over 256 KiB).')]
    : [{ type: 'image', data: data.toString('base64'), mimeType: artifact.mediaType }];
}

/** What a photograph is and may be used for, on one line. */
const credited = ({ author, licence, page }: ArtifactCredit) => `by ${author}, ${licence}, ${page}`;

function photosOf({ source, photos, sheet, more, remarks }: PhotosOffered): Content {
  const count = String(photos.length);
  const lines = [
    // Of a search, this line alone goes to the transcript.
    `${count} ${photos.length === 1 ? 'photograph' : 'photographs'} from ${source}.`,
    ...remarks,
    ...(photos.length > 0
      ? [
          'Publish one with its id as photo. The numbers are those in the picture.',
          ...photos.map(
            ({ id, title, width, height, credit }, index) =>
              `${String(index + 1)}. ${id}, ${String(width)} x ${String(height)}, "${title}", by ${credit.author}, ${credit.licence}`,
          ),
        ]
      : ['Search with other or fewer words.']),
    ...(more ? ['There are more with the next page.'] : []),
  ];

  return [
    text(lines.join('\n')),
    ...(sheet
      ? [
          {
            type: 'image' as const,
            data: sheet.data.toString('base64'),
            mimeType: sheet.mediaType,
          },
        ]
      : []),
  ];
}

async function call(
  port: TurnArtifacts,
  name: ArtifactToolName,
  input: unknown,
  cancelled: AbortSignal,
): Promise<Content> {
  switch (name) {
    case 'publish_artifact': {
      const artifact = await port.publish(input);
      const { missingPictures = [] } = artifact;

      return [
        text(
          `Published version ${String(artifact.version)}.${
            missingPictures.length > 0
              ? ` The user does not see these pictures in it, correct them:\n${missingPictures.map((missing) => `- ${missing}`).join('\n')}\n`
              : ' '
          }Put this line into your final answer, on a line of its own:\n\n${artifactReference(artifact)}`,
        ),
      ];
    }

    case 'list_artifacts': {
      const artifacts = await port.list();

      return [
        text(
          [
            // Of a list, this line alone goes to the transcript.
            `Artifacts: ${String(artifacts.length)}`,
            ...(artifacts.length > 0 ? ['Each line ends with the reference that shows it.'] : []),
            ...artifacts.map(listed),
          ].join('\n'),
        ),
      ];
    }

    case 'read_artifact': {
      const read = await port.read(input);

      return [
        text(facts(read.artifact)),
        text(
          `The reference that shows this version: ${artifactReference(read.artifact)}${
            read.hasStyles
              ? '\nIt has a style file, which is not part of this text. The next version keeps it unless you name another.'
              : ''
          }${read.artifact.credit ? `\nA photograph ${credited(read.artifact.credit)}` : ''}`,
        ),
        ...contentOf(read),
      ];
    }

    case 'view_artifact': {
      const { artifact, width, height, theme, parts, report, pictures } = await port.view(
        input,
        cancelled,
      );
      const shown = `${String(parts.from)}-${String(parts.to)} of ${String(parts.of)}`;

      return [
        text(facts(artifact, { width, height, theme, parts: shown })),
        text(report),
        ...pictures.map(({ data, mediaType }): Content[number] => ({
          type: 'image',
          data: data.toString('base64'),
          mimeType: mediaType,
        })),
      ];
    }

    case 'fetch_image': {
      const answer = await port.fetchImage!(input, cancelled);
      if ('photos' in answer) {
        return photosOf(answer);
      }

      const { artifact, width, height } = answer;

      return [
        text(facts(artifact, { width, height })),
        text(
          `Show it in your HTML as ${artifactAddress(artifact.artifactId, artifact.version)}. It is a photograph${artifact.credit ? ` ${credited(artifact.credit)}` : ''}\nSpecFlow keeps the author and the licence with it. When the licence is CC BY or CC BY-SA, also name the author on the page.`,
        ),
      ];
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
    { capabilities: { tools: {} }, instructions: artifactServerInstructions },
  );
  const offered = offeredArtifactTools(port);
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: artifactTools.filter(({ name }) => offered.includes(name)),
  }));
  server.setRequestHandler(
    CallToolRequestSchema,
    async ({ params }, { signal }): Promise<CallToolResult> => {
      const name = offered.find((tool) => tool === params.name);
      if (!name) {
        throw new McpError(ErrorCode.InvalidParams, 'Unknown artifact tool.');
      }

      try {
        return { content: await call(port, name, params.arguments ?? {}, signal) };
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
    },
  );

  return server;
}
