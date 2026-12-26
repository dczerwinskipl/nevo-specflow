import { createHash } from 'node:crypto';

import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';
import {
  CreateDocumentsInputSchema,
  DocumentContentSchema,
  DocumentOperationInputSchema,
  DocumentOperationResultSchema,
  DocumentQuerySchema,
  IdSchema,
  SaveInputSchema,
  SaveResultSchema,
  SpecIdSchema,
  TaskIdSchema,
} from '@nevo/specflow-contracts/documents';
import { TaskDocumentTreeSchema } from '@nevo/specflow-contracts/tasks';
import { DocumentError } from '@nevo/specflow-engine';

import type { ProjectIdSource } from '../../specs';
import { contractRef } from '../../../server/shared-contracts';
import { matchesEtag, sendNotModified } from '../../../server/etag';
import {
  documentReadErrorResponses,
  documentRoute,
  documentWriteErrorResponses,
  manageGuard,
  viewGuard,
} from '../content/route-support';
import {
  FRAMED_RESPONSES,
  FRAMED_ROUTE_CONFIG,
  RAW_RESPONSES,
  RAW_ROUTE_CONFIG,
  RawQuerySchema,
  sendFramedDocument,
  sendRawDocument,
} from '../content/served-bytes';
import {
  CREATE_DOCUMENTS_BODY_LIMIT_BYTES,
  OPERATION_BODY_LIMIT_BYTES,
  SAVE_BODY_LIMIT_BYTES,
} from '../write/limits';
import type { TaskDocumentSource } from './task-document-source';

const TaskParamsSchema = Type.Object(
  { specId: SpecIdSchema, taskId: TaskIdSchema },
  { additionalProperties: false },
);
const TaskDocumentParamsSchema = Type.Object(
  { specId: SpecIdSchema, taskId: TaskIdSchema, documentId: IdSchema },
  { additionalProperties: false },
);

/** Opts a route into the `DOCUMENT_TOO_LARGE` answer for a body above its limit (server error handler). */
const OVERSIZED_BODY = { oversizedBodyCode: 'DOCUMENT_TOO_LARGE' } as const;

export interface TaskDocumentRoutesOptions {
  /** Absent (no Engine, demo): every route answers `SPEC_SOURCE_UNAVAILABLE`. */
  readonly source?: TaskDocumentSource;
  readonly projectId?: ProjectIdSource;
}

/**
 * The documents of a Task (`reference.api.specification-documents`, "Task documents"), mirroring the
 * Specification document routes: View for the reads, Manage for the writes (checked before the body
 * is read), the stable `{error, code, details}` body for every refusal. The commit of a write and its
 * operation status follow the Specification's (`/api/specs/:specId/document-operations/...`).
 */
export const taskDocumentRoutes: FastifyPluginCallback<TaskDocumentRoutesOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const need = (): TaskDocumentSource => {
    if (!options.source) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The document source is unavailable.');
    }

    return options.source;
  };

  const open = (specId: string, taskId: string, documentId: string) => {
    const source = need();
    if (!source.open) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The document source is unavailable.');
    }

    return source.open(specId, taskId, documentId);
  };

  typed.get(
    '/api/specs/:specId/tasks/:taskId/document-tree',
    {
      preHandler: viewGuard(options.projectId),
      schema: {
        tags: ['Documents'],
        summary: 'Read the documents of a Task',
        description:
          'Read Engine-owned Task document tree, scoped to its Specification and Task under spec.view. The Task folder and task.yaml registry determine required/registered/dangling paths, separate from Specification documents. Same document action vocabulary and safe content kinds; documents[].actions.acceptInitial says whether accepting the initial content is available now and why not.',
        params: TaskParamsSchema,
        response: { 200: TaskDocumentTreeSchema, 304: Type.Null(), ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId, taskId } = request.params;
      const tree = await need().tree(specId, taskId);
      // Over the whole listing: a file revision changes it, not only the registry.
      const etag = '"' + createHash('sha1').update(JSON.stringify(tree)).digest('base64url') + '"';
      reply.header('ETag', etag);
      if (matchesEtag(request.headers['if-none-match'], etag)) {
        return sendNotModified(reply);
      }

      return reply.code(200).send(tree);
    }),
  );

  typed.get(
    '/api/specs/:specId/tasks/:taskId/documents/:documentId',
    {
      preHandler: viewGuard(options.projectId),
      schema: {
        tags: ['Documents'],
        summary: 'Read a Task document',
        description:
          'Read an individual Task document as JSON text/metadata, optionally at an exact recorded revision. Requires spec.view and current Task/source membership; unavailable revision never returns latest content. Task document reads do not reconstruct Workflow state or write files.',
        params: TaskDocumentParamsSchema,
        querystring: DocumentQuerySchema,
        response: { 200: DocumentContentSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId, taskId, documentId } = request.params;
      const content = await need().read(specId, taskId, documentId, request.query.revision);
      // An adapter must answer for the document that was asked for; anything else is a defect.
      if (content.id !== documentId) {
        throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The document source is unavailable.');
      }

      return reply.code(200).send(content);
    }),
  );

  typed.get(
    '/api/specs/:specId/tasks/:taskId/documents/:documentId/raw',
    {
      preHandler: viewGuard(options.projectId),
      config: RAW_ROUTE_CONFIG,
      schema: {
        tags: ['Documents'],
        summary: 'Read the raw content of a Task document',
        description:
          'Stream the bytes of a Task document under spec.view, with the same content types, headers, download option and conditional answers as the raw content of a Specification document.',
        params: TaskDocumentParamsSchema,
        querystring: RawQuerySchema,
        response: RAW_RESPONSES,
      },
    },
    documentRoute(async (request, reply) => {
      const { specId, taskId, documentId } = request.params;
      const opened = await open(specId, taskId, documentId);

      return sendRawDocument(request, reply, opened, request.query.download === '1');
    }),
  );

  typed.get(
    '/api/specs/:specId/tasks/:taskId/documents/:documentId/framed',
    {
      preHandler: viewGuard(options.projectId),
      config: FRAMED_ROUTE_CONFIG,
      schema: {
        tags: ['Documents'],
        summary: 'Read an HTML Task document for a frame',
        description:
          'Answer an .html document of a Task as the document of a sandboxed frame of the application, under spec.view, with the same isolation, limits and refusals as an HTML document of a Specification.',
        params: TaskDocumentParamsSchema,
        response: FRAMED_RESPONSES,
      },
    },
    documentRoute((request, reply) => {
      const { specId, taskId, documentId } = request.params;

      return sendFramedDocument(
        request,
        reply,
        async () => open(specId, taskId, documentId),
        options.source?.pictures?.bind(options.source, specId, taskId),
      );
    }),
  );

  typed.put(
    '/api/specs/:specId/tasks/:taskId/documents/:documentId',
    {
      onRequest: manageGuard(options.projectId),
      bodyLimit: SAVE_BODY_LIMIT_BYTES,
      config: OVERSIZED_BODY,
      schema: {
        tags: ['Documents'],
        summary: 'Write a Task document',
        description:
          'Save text content of a Task document with operationId and expectedRevision under spec.manage. Engine serializes the write with Task workflow state. Success acknowledges disk write/commit state, not unrelated workflow transitions.',
        params: TaskDocumentParamsSchema,
        body: SaveInputSchema,
        response: { 200: SaveResultSchema, ...documentWriteErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId, taskId, documentId } = request.params;

      return reply.code(200).send(await need().save(specId, taskId, documentId, request.body));
    }),
  );

  typed.post(
    '/api/specs/:specId/tasks/:taskId/documents',
    {
      onRequest: manageGuard(options.projectId),
      bodyLimit: CREATE_DOCUMENTS_BODY_LIMIT_BYTES,
      config: OVERSIZED_BODY,
      schema: {
        tags: ['Documents'],
        summary: 'Add a Task document',
        description:
          'Add a Task document under the Task resource registry. Server enforces Task path, content/type and registration rules. Success returns documented operation result and revision; task-specific output artifact policy remains Engine-owned.',
        params: TaskParamsSchema,
        body: CreateDocumentsInputSchema,
        response: {
          200: contractRef(DocumentOperationResultSchema),
          ...documentWriteErrorResponses,
        },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId, taskId } = request.params;

      return reply.code(200).send(await need().create(specId, taskId, request.body));
    }),
  );

  typed.post(
    '/api/specs/:specId/tasks/:taskId/document-operations',
    {
      onRequest: manageGuard(options.projectId),
      bodyLimit: OPERATION_BODY_LIMIT_BYTES,
      config: OVERSIZED_BODY,
      schema: {
        tags: ['Documents'],
        summary: 'Start a Task document operation',
        description:
          'Rename, move, delete or classify a Task document, or accept its initial content as it is (action accept-initial: the registry stops recording a baseline, the file is unchanged, a no-op once authored), under spec.manage. Task registry, required path and revision checks remain authoritative; a successful operation returns typed result. Never change another Task or Specification document.',
        params: TaskParamsSchema,
        body: DocumentOperationInputSchema,
        response: {
          200: contractRef(DocumentOperationResultSchema),
          ...documentWriteErrorResponses,
        },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId, taskId } = request.params;

      return reply.code(200).send(await need().operate(specId, taskId, request.body));
    }),
  );

  done();
};
