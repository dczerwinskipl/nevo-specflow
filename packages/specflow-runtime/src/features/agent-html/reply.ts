import type { FastifyReply, FastifyRequest } from 'fastify';
import { Type, type TSchema } from 'typebox';

import { matchesEtag, sendNotModified } from '../../server/etag';
import { framedHtml, type HtmlAnswer, type HtmlContent } from './document';

/** Agent HTML with its own headers, compressed as the application is: it may carry a style file. */
export function sendHtml(
  request: FastifyRequest,
  reply: FastifyReply,
  { body, headers }: HtmlAnswer,
) {
  reply.headers(headers);

  return matchesEtag(request.headers['if-none-match'], headers.ETag!)
    ? sendNotModified(reply)
    : reply.type('text/html; charset=utf-8').compress(body);
}

/**
 * HTML an agent wrote, wherever it is stored, as the document of a sandboxed frame of the
 * application: the only form in which a browser runs it. Anything but a frame gets a refusal in
 * plain text, before the content is read.
 */
export async function sendFramedHtml(
  request: FastifyRequest,
  reply: FastifyReply,
  content: () => Promise<HtmlContent>,
) {
  // Not sent over plain HTTP to another host: the script of the document covers that case.
  const destination = request.headers['sec-fetch-dest'];
  if (destination !== undefined && destination !== 'iframe') {
    return reply
      .code(403)
      .headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      .type('text/plain; charset=utf-8')
      .send('Open this preview in SpecFlow.');
  }

  return sendHtml(request, reply, framedHtml(await content()));
}

/** OpenAPI: the 403 of a route that answers framed HTML, `refusal` being the one of its capability. */
export const framedHtmlRefusal = (refusal: TSchema) => ({
  description:
    'The caller may not view the content; or, as plain text, HTML was requested for anything but a frame.',
  content: {
    'application/json': { schema: refusal },
    'text/plain': { schema: Type.String() },
  },
});

/** OpenAPI: the 200 of a route that answers only framed HTML. */
export const framedHtmlResponse = {
  description: 'The document of a sandboxed frame of the application.',
  mediaType: '*/*',
  headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      'Sandbox policy: no other resource, and no script except inline ones.',
    'Connection-Allowlist': '(): no connection of any kind.',
    Vary: 'Accept-Encoding, Sec-Fetch-Dest.',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ETag: 'Strong validator: the digest of the bytes as sent.',
  },
} as const;
