import { lookup } from 'node:dns/promises';
import { Agent as HttpsAgent } from 'node:https';
import { isIP } from 'node:net';

const ALLOWED_PUSH_HOST_SUFFIXES = ['.notify.windows.com', '.push.apple.com'] as const;

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'updates-autopush.stage.mozaws.net',
  'web.push.apple.com',
]);

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/u;

export function isAllowedPushHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/u, '');
  if (!normalized) {
    return false;
  }

  if (ALLOWED_PUSH_EXACT_HOSTS.has(normalized)) {
    return true;
  }

  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => normalized.length > suffix.length && normalized.endsWith(suffix),
  );
}

/** Rejects loopback, private, link-local, CGNAT, documentation, multicast, and non-global IPv4/IPv6 addresses. */
export function isProhibitedIpAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }

    const [a, b, c] = parts as [number, number, number, number];
    if (
      a === 0 || // 0.0.0.0/8
      a === 10 || // 10.0.0.0/8
      a === 127 || // 127.0.0.0/8
      (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 (CGNAT / Tailscale)
      (a === 169 && b === 254) || // 169.254.0.0/16 (link-local / metadata)
      (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
      (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24
      (a === 192 && b === 0 && c === 2) || // 192.0.2.0/24 (TEST-NET-1)
      (a === 192 && b === 168) || // 192.168.0.0/16
      (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15
      (a === 198 && b === 51 && c === 100) || // 198.51.100.0/24 (TEST-NET-2)
      (a === 203 && b === 0 && c === 113) || // 203.0.113.0/24 (TEST-NET-3)
      a >= 224 // multicast & reserved
    ) {
      return true;
    }

    return false;
  }

  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower.startsWith('::ffff:')) {
      return isProhibitedIpAddress(lower.slice(7));
    }

    if (
      lower === '::' ||
      lower === '::1' ||
      /^fe[89ab][0-9a-f]:/u.test(lower) || // fe80::/10 link-local
      lower.startsWith('fc') || // fc00::/7 ULA
      lower.startsWith('fd') || // fc00::/7 ULA
      lower.startsWith('ff') || // ff00::/8 multicast
      lower.startsWith('100::') || // 100::/64 discard
      lower.startsWith('2001:db8:') // 2001:db8::/32 documentation
    ) {
      return true;
    }

    return false;
  }

  return true;
}

export class PushSubscriptionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PushSubscriptionValidationError';
  }
}

export function validatePushSubscriptionInput(input: {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}): URL {
  let url: URL;
  try {
    url = new URL(input.endpoint);
  } catch {
    throw new PushSubscriptionValidationError('Invalid push subscription endpoint URL.');
  }

  if (url.protocol !== 'https:') {
    throw new PushSubscriptionValidationError('Push subscription endpoint must use HTTPS.');
  }

  if (url.username || url.password) {
    throw new PushSubscriptionValidationError(
      'Push subscription endpoint must not include credentials.',
    );
  }

  if (url.port && url.port !== '443') {
    throw new PushSubscriptionValidationError(
      'Push subscription endpoint must use standard HTTPS port.',
    );
  }

  if (isIP(url.hostname) !== 0) {
    throw new PushSubscriptionValidationError('Push subscription endpoint must use a hostname.');
  }

  if (!isAllowedPushHostname(url.hostname)) {
    throw new PushSubscriptionValidationError(
      'Push subscription endpoint host is not a supported browser push service.',
    );
  }

  if (!BASE64URL_RE.test(input.keys.p256dh) || input.keys.p256dh.length < 20) {
    throw new PushSubscriptionValidationError('Invalid push subscription p256dh key.');
  }

  if (!BASE64URL_RE.test(input.keys.auth) || input.keys.auth.length < 16) {
    throw new PushSubscriptionValidationError('Invalid push subscription auth key.');
  }

  return url;
}

/** Resolves DNS and rejects prohibited IPs. */
export async function resolveSafePushAddresses(
  hostname: string,
): Promise<readonly { readonly address: string; readonly family: 4 | 6 }[]> {
  if (!isAllowedPushHostname(hostname)) {
    throw new PushSubscriptionValidationError('Push endpoint host is not allowed.');
  }

  const records = await lookup(hostname, { all: true, verbatim: true });
  if (records.length === 0) {
    throw new PushSubscriptionValidationError('Push endpoint host did not resolve.');
  }

  const verified: { address: string; family: 4 | 6 }[] = [];
  for (const record of records) {
    if (isProhibitedIpAddress(record.address)) {
      throw new PushSubscriptionValidationError('Push endpoint resolved to a prohibited IP.');
    }

    verified.push({
      address: record.address,
      family: record.family === 6 ? 6 : 4,
    });
  }

  return verified;
}

/** Resolves DNS right before outbound delivery to verify destination. */
export async function assertSafePushDestination(endpoint: string): Promise<void> {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || !isAllowedPushHostname(url.hostname)) {
    throw new PushSubscriptionValidationError('Push endpoint is not allowed.');
  }

  await resolveSafePushAddresses(url.hostname);
}

/**
 * HTTPS agent whose custom `lookup` binds each outbound socket directly to a DNS-verified global IP,
 * eliminating DNS-rebinding TOCTOU between validation and TCP connect.
 */
export function createPinnedPushAgent(): HttpsAgent {
  return new HttpsAgent({
    keepAlive: false,
    lookup: (hostname, options, callback) => {
      void resolveSafePushAddresses(hostname)
        .then((addresses) => {
          const all =
            typeof options === 'object' && options !== null && 'all' in options && options.all;
          if (all) {
            (
              callback as (
                err: NodeJS.ErrnoException | null,
                addresses: { address: string; family: number }[],
              ) => void
            )(
              null,
              addresses.map((a) => ({ address: a.address, family: a.family })),
            );
          } else {
            const first = addresses[0]!;
            (
              callback as (
                err: NodeJS.ErrnoException | null,
                address: string,
                family: number,
              ) => void
            )(null, first.address, first.family);
          }
        })
        .catch((error: unknown) => {
          const err = error instanceof Error ? error : new Error('DNS validation failed');
          callback(err, '', 4);
        });
    },
  });
}
