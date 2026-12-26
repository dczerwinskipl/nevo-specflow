import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import type { IncomingHttpHeaders } from 'node:http';
import { request } from 'node:https';
import { BlockList, isIPv6, type LookupFunction } from 'node:net';

import { PhotoRefusal } from './port';
import { addressOn } from './source';

const REQUEST_LIMIT_MS = 10_000;
const REDIRECTS = 3;
/** Only what the request is, as the services ask for: nothing about the project or its owner. */
const CLIENT = 'PhotoSearchClient/1.0';

/** Addresses that are not on the public internet. A name of a photo service never leads there. */
const notPublic = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  notPublic.addSubnet(network, prefix, 'ipv4');
}

for (const [network, prefix] of [
  // An IPv4 address in the form of IPv6 (`::ffff:`) is checked by the rules above.
  ['::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  notPublic.addSubnet(network, prefix, 'ipv6');
}

export const isPublicAddress = (address: string): boolean =>
  !notPublic.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');

type ResolveAll = (
  hostname: string,
  done: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

/** Resolves a name only when every address of it is public; the connection uses what was checked. */
export function publicLookup(
  resolve: ResolveAll = (hostname, done) => {
    dnsLookup(hostname, { all: true }, done);
  },
): LookupFunction {
  return (hostname, options, done) => {
    resolve(hostname, (error, addresses) => {
      const [first] = addresses ?? [];
      if (error || !first) {
        done(error ?? new Error('The name has no address.'), '');
      } else if (!addresses.every(({ address }) => isPublicAddress(address))) {
        done(new Error('The name leads to an address that is not public.'), '');
      } else if (options.all) {
        done(null, addresses);
      } else {
        done(null, first.address, first.family);
      }
    });
  };
}

export interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: AsyncIterable<Buffer>;
}
/** Sends one GET request and follows nothing. */
export type Send = (
  url: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
) => Promise<Answer>;

const sendHttps: Send = (url, headers, signal) =>
  new Promise((resolve, reject) => {
    request(url, { headers, signal, lookup: publicLookup(), agent: false }, (response) => {
      // An answer that is left unread ends with an error that nobody waits for.
      response.on('error', () => undefined);
      resolve({ status: response.statusCode ?? 0, headers: response.headers, body: response });
    })
      .on('error', reject)
      .end();
  });

export interface GetOptions {
  /** The hosts the request, and every redirect of it, may go to. */
  readonly hosts: readonly string[];
  readonly maxBytes: number;
  readonly signal: AbortSignal;
  /** Sent to the first host only. */
  readonly headers?: Readonly<Record<string, string>>;
}
export interface PhotoNetwork {
  /** The status and the body of the last answer; the body only of a 200. */
  get(url: string, options: GetOptions): Promise<{ status: number; data: Buffer }>;
}

async function bodyOf({ headers, body }: Answer, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  const assertSize = (size: number) => {
    if (size > maxBytes) {
      throw new PhotoRefusal('The answer of the photo service is too large.');
    }
  };

  assertSize(Number(headers['content-length'] ?? 0));
  for await (const chunk of body) {
    bytes += chunk.length;
    assertSize(bytes);
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

/** The one way out of this feature: https to fixed hosts, bounded in time and bytes. */
export function createPhotoNetwork(send: Send = sendHttps): PhotoNetwork {
  return {
    async get(url, { hosts, maxBytes, signal, headers = {} }) {
      const stopped = new AbortController();
      const limited = AbortSignal.any([
        signal,
        stopped.signal,
        AbortSignal.timeout(REQUEST_LIMIT_MS),
      ]);
      let address = url;
      try {
        for (let redirects = 0; redirects <= REDIRECTS; redirects += 1) {
          if (addressOn(hosts, address) === undefined) {
            throw new PhotoRefusal(
              'The photo service leads to another address, which is not followed.',
            );
          }

          const answer = await send(
            address,
            { 'User-Agent': CLIENT, ...(redirects === 0 ? headers : {}) },
            limited,
          );
          const { location } = answer.headers;
          if ([301, 302, 303, 307, 308].includes(answer.status) && location !== undefined) {
            if (!URL.canParse(location, address)) {
              throw new PhotoRefusal('The answer of the photo service is damaged.');
            }

            address = new URL(location, address).href;
            continue;
          }

          return {
            status: answer.status,
            data: answer.status === 200 ? await bodyOf(answer, maxBytes) : Buffer.alloc(0),
          };
        }

        throw new PhotoRefusal('The photo service leads from one address to the next.');
      } catch (error) {
        if (error instanceof PhotoRefusal || signal.aborted) {
          throw error;
        }

        throw new PhotoRefusal(
          'The photo service cannot be reached. Try again, or go on without photographs and say so.',
          { cause: error },
        );
      } finally {
        // Ends the connection of an answer that was not read to its end.
        stopped.abort();
      }
    },
  };
}

/** The JSON of a 200, or `undefined` for a body that is none. */
export function jsonOf(data: Buffer): unknown {
  try {
    return JSON.parse(data.toString('utf8'));
  } catch {
    return undefined;
  }
}

/** The refusal of an answer that is not a 200. */
export const refusedBy = (source: string, status: number): PhotoRefusal =>
  new PhotoRefusal(
    status === 429
      ? `${source} takes no more requests for about a minute. Do something else first and try again then, or go on without photographs and say so.`
      : `${source} answered with an error (${String(status)}). Try again, or go on without photographs and say so.`,
  );
