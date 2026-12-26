import type { FastifyPluginCallback } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { SpecificationDocumentParamsSchema } from '@nevo/specflow-contracts/documents';
import { DocumentError } from '@nevo/specflow-engine';

import { documentRoute, viewGuard, type DocumentReadEndpointOptions } from './route-support';
import {
  FRAMED_RESPONSES,
  FRAMED_ROUTE_CONFIG,
  RAW_RESPONSES,
  RAW_ROUTE_CONFIG,
  RawQuerySchema,
  sendFramedDocument,
  sendRawDocument,
} from './served-bytes';

/**
 * `GET /api/specs/:specId/documents/:documentId/raw[?download=1]`: the file bytes with the safe
 * headers of the reference. Every check that can refuse happens before the first byte is sent. And
 * `.../framed`: an HTML document as the document of a sandboxed frame.
 */
export const rawDocumentEndpoint: FastifyPluginCallback<DocumentReadEndpointOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const open = (specId: string, documentId: string) => {
    if (!options.source?.open) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The document source is unavailable.');
    }

    return options.source.open(specId, documentId);
  };

  typed.get(
    '/api/specs/:specId/documents/:documentId/raw',
    {
      preHandler: viewGuard(options.projectId),
      config: RAW_ROUTE_CONFIG,
      schema: {
        tags: ['Documents'],
        summary: 'Read the raw content of a document',
        description:
          'Stream raw image or binary/text bytes for a document under spec.view, with validated safe Content-Type, Content-Disposition, Content-Length, X-Content-Type-Options and sandbox CSP. Query download accepts only 0 or 1; default safe inline for approved images, forced attachment for non-image or download=1. The stream is released on 304/abort/error, and all authorization/validation happens before sending bytes. A strong ETag permits If-None-Match/304. SVG has image media type to allow img rendering but sandbox CSP prevents script execution as a page.',
        params: SpecificationDocumentParamsSchema,
        querystring: RawQuerySchema,
        response: RAW_RESPONSES,
      },
    },
    documentRoute(async (request, reply) =>
      sendRawDocument(
        request,
        reply,
        await open(request.params.specId, request.params.documentId),
        request.query.download === '1',
      ),
    ),
  );

  typed.get(
    '/api/specs/:specId/documents/:documentId/framed',
    {
      preHandler: viewGuard(options.projectId),
      config: FRAMED_ROUTE_CONFIG,
      schema: {
        tags: ['Documents'],
        summary: 'Read an HTML document for a frame',
        description:
          'Answer an .html document of a Specification as the document of a sandboxed frame of the application, under spec.view: the script of the Runtime, the content and, as data in it, the images of the Specification that it refers to by relative paths, up to 16 MiB together, with the policy and headers that isolate an HTML artifact. A request whose Sec-Fetch-Dest is anything but iframe gets 403 as plain text. Any other document is 404 DOCUMENT_NOT_FOUND, HTML above 1 MiB 413 DOCUMENT_TOO_LARGE. A strong ETag permits If-None-Match/304. The raw route keeps serving HTML as plain text.',
        params: SpecificationDocumentParamsSchema,
        response: FRAMED_RESPONSES,
      },
    },
    documentRoute((request, reply) =>
      sendFramedDocument(
        request,
        reply,
        async () => open(request.params.specId, request.params.documentId),
        options.source?.pictures?.bind(options.source, request.params.specId),
      ),
    ),
  );
  done();
};
