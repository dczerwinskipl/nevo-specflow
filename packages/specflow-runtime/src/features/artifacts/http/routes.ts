import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import {
  SessionArtifactListSchema,
  SessionArtifactVersionReadSchema,
  SessionCapabilities,
  SessionIdSchema,
  SessionUuidSchema,
  type SessionArtifact,
} from '@nevo/specflow-contracts/sessions';

import { matchesEtag, sendNotModified } from '../../../server/etag';
import {
  SESSION_ROUTE_REFUSALS,
  SessionError,
  authorizeSessionIdentity,
  capabilityRefusal,
  sessionErrors,
  sessionScope,
  type ListedArtifact,
  type SessionIdentity,
} from '../../sessions';
import type { Artifacts } from '../artifacts';
import { exportedHtml, framedHtml, type HtmlAnswer } from '../html/document';

export interface ArtifactRoutesOptions {
  /** Absent in the demo, where no Session has artifacts. */
  readonly artifacts?: Pick<Artifacts, 'list' | 'read'>;
  /** The stored identity of a Session, or `SESSION_NOT_FOUND`. */
  readonly identity: (sessionId: string) => Promise<SessionIdentity>;
}

interface ArtifactParams {
  sessionId: string;
  artifactId: string;
  version: string;
}

const closed = { additionalProperties: false } as const;
const SessionParams = Type.Object({ sessionId: SessionIdSchema }, closed);
/** Wire form: the Runtime does not coerce types, so `version` arrives as digits (1..1000000). */
const VersionParams = Type.Object(
  {
    sessionId: SessionIdSchema,
    artifactId: SessionUuidSchema,
    version: Type.String({
      pattern: '^(?:[1-9][0-9]{0,5}|1000000)$',
      description: 'The number of the version, from 1.',
    }),
  },
  closed,
);
/** The refusal of the capability, or of HTML opened outside a frame. */
const contentRefusal = {
  description:
    'The caller may not view the Session; or, as plain text, HTML was requested for anything but a frame.',
  content: {
    'application/json': { schema: capabilityRefusal[403] },
    'text/plain': { schema: Type.String() },
  },
};
const route = {
  config: { rateLimit: { max: 600, timeWindow: '1 minute' } },
  tags: ['Sessions'],
};

/** Agent HTML with its own headers, compressed as the application is: it may carry a style file. */
function sendHtml(request: FastifyRequest, reply: FastifyReply, { body, headers }: HtmlAnswer) {
  reply.headers(headers);

  return matchesEtag(request.headers['if-none-match'], headers.ETag!)
    ? sendNotModified(reply)
    : reply.type('text/html; charset=utf-8').compress(body);
}

/**
 * What agents published, read by a person through a Session they may view. Content is shown to
 * browsers only as what it is: a type of the fixed list, never sniffed. Only HTML runs, and only in
 * the sandboxed frame of the application (`html/document.ts`).
 */
export function registerArtifactRoutes(app: FastifyInstance, options: ArtifactRoutesOptions): void {
  const authorize = (request: FastifyRequest) =>
    authorizeSessionIdentity(
      request,
      () => options.identity((request.params as ArtifactParams).sessionId),
      SessionCapabilities.capabilities.View,
    );
  async function stored(request: FastifyRequest) {
    const { sessionId, artifactId, version } = request.params as ArtifactParams;
    if (!options.artifacts) {
      throw new SessionError('SESSION_RESOURCE_NOT_FOUND', 'A demo Session has no artifacts.');
    }

    return options.artifacts.read(sessionId, artifactId, Number(version));
  }

  app.get(
    '/api/sessions/:sessionId/artifacts',
    {
      config: {
        ...route.config,
        openApiResponses: sessionErrors(...SESSION_ROUTE_REFUSALS, 'SESSION_NOT_FOUND'),
      },
      schema: {
        tags: route.tags,
        summary: 'List the artifacts of a Session',
        description:
          'List what the agent of a Session published or showed in an answer, by the latest version of each artifact, newest first. Requires session.view of this Session, which is enough for every artifact it shows. The Session that published an artifact first and a title of another Session that shows it appear only when the caller may view those Sessions too; the number of other Sessions counts all of them. The stream event `artifacts` says when to read the list again. In demo mode the list is empty.',
        params: SessionParams,
        response: { 200: SessionArtifactListSchema, ...capabilityRefusal },
      },
      preHandler: authorize,
    },
    async (request) => {
      const { sessionId } = request.params as ArtifactParams;
      const listed = (await options.artifacts?.list(sessionId)) ?? [];

      return { items: listed.map((artifact) => listedArtifact(request, sessionId, artifact)) };
    },
  );

  app.get(
    '/api/sessions/:sessionId/artifacts/:artifactId/versions/:version',
    {
      config: {
        ...route.config,
        openApiResponses: sessionErrors(
          ...SESSION_ROUTE_REFUSALS,
          'SESSION_NOT_FOUND',
          'SESSION_RESOURCE_NOT_FOUND',
        ),
      },
      schema: {
        tags: route.tags,
        summary: 'Read one version of an artifact',
        description:
          'Read the facts of one version, the numbers and times of every version, and the text of a Mermaid or Markdown artifact; an image and HTML have no text. Requires session.view of a Session that published or shows the artifact. An artifact or version that does not exist and one this Session does not show get the same 404. A version never changes.',
        params: VersionParams,
        response: { 200: SessionArtifactVersionReadSchema, ...capabilityRefusal },
      },
      preHandler: authorize,
    },
    async (request) => {
      const { artifact, versions, content } = await stored(request);

      return {
        artifact,
        versions,
        ...(artifact.type === 'image' || artifact.type === 'html'
          ? {}
          : { text: (await content()).toString('utf8') }),
      };
    },
  );

  app.get(
    '/api/sessions/:sessionId/artifacts/:artifactId/versions/:version/content',
    {
      config: {
        ...route.config,
        openApiBinaryResponse: true,
        openApiResponses: {
          200: {
            description: 'The bytes of the version.',
            mediaType: '*/*',
            headers: {
              'Content-Type': 'The media type of the version, of the fixed list.',
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy':
                'Sandbox policy: no other resource, and no script except inline ones of HTML.',
              'Connection-Allowlist': '() for HTML: no connection of any kind.',
              Vary: 'Accept-Encoding, Sec-Fetch-Dest, for HTML.',
              'Cross-Origin-Resource-Policy': 'same-origin',
              ETag: 'Strong validator: the digest of the bytes as sent.',
            },
          },
          ...sessionErrors(
            ...SESSION_ROUTE_REFUSALS,
            'SESSION_NOT_FOUND',
            'SESSION_RESOURCE_NOT_FOUND',
          ),
        },
      },
      schema: {
        tags: route.tags,
        summary: 'Read the content of one version of an artifact',
        description:
          'Read the bytes of one version, for an image to show it. HTML is answered as the document of a sandboxed frame of the application: the script of the Runtime, the style file and the content, with a policy that isolates it. A request for HTML whose Sec-Fetch-Dest is anything but iframe gets 403 as plain text. The same access and the same 404 as the version itself. Cache-Control: private, no-cache with the digest as a strong ETag: every read is authorized again, and If-None-Match may then return 304.',
        params: VersionParams,
        response: { 200: Type.Any(), 304: Type.Null(), 403: contentRefusal },
      },
      preHandler: authorize,
    },
    async (request, reply) => {
      const { artifact, digest, content, styles } = await stored(request);
      if (artifact.type === 'html') {
        // Not sent over plain HTTP to another host: the script of the document covers that case.
        const destination = request.headers['sec-fetch-dest'];
        if (destination !== undefined && destination !== 'iframe') {
          return reply
            .code(403)
            .headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
            .type('text/plain; charset=utf-8')
            .send('Open this preview in SpecFlow.');
        }

        const html = { content: await content(), styles: await styles() };

        return sendHtml(request, reply, framedHtml(html));
      }

      const etag = `"${digest}"`;
      reply.headers({
        ETag: etag,
        'Cache-Control': 'private, no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      if (matchesEtag(request.headers['if-none-match'], etag)) {
        return sendNotModified(reply);
      }

      return reply.type(artifact.mediaType).send(await content());
    },
  );

  app.get(
    '/api/sessions/:sessionId/artifacts/:artifactId/versions/:version/export',
    {
      config: {
        ...route.config,
        openApiBinaryResponse: true,
        openApiResponses: {
          200: {
            description: 'A page that holds the version in a sandboxed frame.',
            mediaType: '*/*',
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Disposition': 'attachment, named by the title.',
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy': 'Sandbox policy, in case the file is opened in place.',
              ETag: 'Strong validator: the digest of the bytes as sent.',
            },
          },
          ...sessionErrors(
            ...SESSION_ROUTE_REFUSALS,
            'SESSION_NOT_FOUND',
            'SESSION_RESOURCE_NOT_FOUND',
          ),
        },
      },
      schema: {
        tags: route.tags,
        summary: 'Download one version of an HTML artifact',
        description:
          'Download HTML as one file that works without SpecFlow. A file has no headers, so it isolates the content less than SpecFlow does. The same access and the same 404 as the version itself; any other type has no export and answers that 404 too.',
        params: VersionParams,
        response: { 200: Type.Any(), 304: Type.Null(), ...capabilityRefusal },
      },
      preHandler: authorize,
    },
    async (request, reply) => {
      const { artifact, content, styles } = await stored(request);
      if (artifact.type !== 'html') {
        throw new SessionError('SESSION_RESOURCE_NOT_FOUND', 'Only an HTML artifact is exported.');
      }

      const html = { content: await content(), styles: await styles() };

      return sendHtml(request, reply, exportedHtml(artifact.title, html));
    },
  );
}

/** The other Sessions of an artifact as this caller may know them. */
function listedArtifact(
  request: FastifyRequest,
  sessionId: string,
  { sourceSessionId, sessions, ...artifact }: ListedArtifact,
): SessionArtifact {
  const others = sessions.filter((session) => session.sessionId !== sessionId);
  const viewable = others.filter((session) =>
    request.authz.can({
      resource: SessionCapabilities,
      capability: SessionCapabilities.capabilities.View,
      scope: sessionScope(session, SessionCapabilities.capabilities.View),
    }),
  );
  const source = viewable.find((session) => session.sessionId === sourceSessionId);
  const title = viewable.find((session) => session.title !== undefined)?.title;

  return {
    ...artifact,
    ...(source
      ? {
          sourceSession: {
            sessionId: source.sessionId,
            ...(source.title !== undefined ? { title: source.title } : {}),
          },
        }
      : {}),
    otherSessions: { count: others.length, ...(title !== undefined ? { title } : {}) },
  };
}
