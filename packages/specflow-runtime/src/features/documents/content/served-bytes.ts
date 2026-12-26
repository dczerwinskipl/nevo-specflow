import { buffer } from 'node:stream/consumers';

import type { FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { AuthorizationForbiddenErrorResponseSchema } from '@nevo/specflow-contracts/authorization';
import { DocumentError, TEXT_CONTENT_MAX_BYTES, type OpenedDocument } from '@nevo/specflow-engine';

import { matchesEtag, sendNotModified } from '../../../server/etag';
import { contractRef } from '../../../server/shared-contracts';
import { framedHtmlRefusal, framedHtmlResponse, sendFramedHtml } from '../../agent-html';
import { rawEtag, rawNotModifiedHeaders, rawResponseHeaders } from './raw-headers';
import { documentReadErrorResponses } from './route-support';

/** What the `raw` and `framed` routes of Specification and Task documents share. */

export const RawQuerySchema = Type.Object(
  {
    download: Type.Optional(
      Type.Union([Type.Literal('0'), Type.Literal('1')], {
        description:
          '0 requests safe inline rendering of approved image formats; 1 forces attachment download. Other values are invalid.',
      }),
    ),
  },
  { additionalProperties: false },
);

export const RAW_ROUTE_CONFIG = {
  openApiBinaryResponse: true,
  openApiResponses: {
    200: {
      description:
        'Raw content bytes of the requested document revision. The actual Content-Type depends on the file; unsafe formats are forced to attachment. The bytes are streamed without JSON serialization.',
      mediaType: '*/*',
      headers: {
        'Content-Type': 'Validated MIME type of the document bytes.',
        'Content-Disposition': 'Safe inline/attachment disposition and sanitized filename.',
        'Content-Length': 'Size of the streamed content in bytes.',
        'X-Content-Type-Options': 'nosniff; browser content-type protection.',
        'Content-Security-Policy': 'Sandbox policy for inline content.',
        ETag: 'Strong content revision validator.',
      },
    },
  },
} as const;
export const RAW_RESPONSES = {
  200: Type.Any(),
  304: Type.Null(),
  ...documentReadErrorResponses,
} as const;

export const FRAMED_ROUTE_CONFIG = {
  openApiBinaryResponse: true,
  openApiResponses: { 200: framedHtmlResponse },
} as const;
export const FRAMED_RESPONSES = {
  200: Type.Any(),
  304: Type.Null(),
  ...documentReadErrorResponses,
  403: framedHtmlRefusal(contractRef(AuthorizationForbiddenErrorResponseSchema)),
} as const;

/**
 * The file bytes with the safe headers of the reference. The stream is destroyed (releasing the
 * file) on a 304, on a client abort and on any error.
 */
export function sendRawDocument<R extends FastifyReply>(
  request: FastifyRequest,
  reply: R,
  opened: OpenedDocument,
  download: boolean,
) {
  if (matchesEtag(request.headers['if-none-match'], rawEtag(opened.metadata.revision))) {
    opened.stream.destroy();

    return sendNotModified(reply.headers(rawNotModifiedHeaders(opened.metadata.revision)));
  }

  // A client that goes away mid-transfer releases the file even if the framework does not.
  reply.raw.once('close', () => {
    if (!opened.stream.destroyed) {
      opened.stream.destroy();
    }
  });

  return reply
    .headers(rawResponseHeaders({ metadata: opened.metadata, download }))
    .code(200)
    .send(opened.stream);
}

/**
 * An `.html` document as the document of a sandboxed frame, isolated like an artifact: a file of
 * the repository is trusted no more than what an agent published. Any other document has no such
 * form.
 */
export function sendFramedDocument(
  request: FastifyRequest,
  reply: FastifyReply,
  open: () => Promise<OpenedDocument>,
) {
  return sendFramedHtml(request, reply, async () => {
    const { metadata, stream } = await open();
    if (metadata.kind !== 'text' || !/\.html$/iu.test(metadata.path)) {
      stream.destroy();

      throw new DocumentError('DOCUMENT_NOT_FOUND', 'Only an HTML document is shown in a frame.');
    }

    if (metadata.size > TEXT_CONTENT_MAX_BYTES) {
      stream.destroy();

      throw new DocumentError('DOCUMENT_TOO_LARGE', 'The document is too large to be shown.');
    }

    return { content: await buffer(stream), styles: undefined };
  });
}
