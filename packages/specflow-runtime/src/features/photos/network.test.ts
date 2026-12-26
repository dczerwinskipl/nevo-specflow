import { describe, expect, it, vi } from 'vitest';

import { createPhotoNetwork, isPublicAddress, publicLookup, type Send } from './network';
import { PhotoRefusal } from './port';

const signal = new AbortController().signal;
const hosts = ['api.photos.test', 'images.photos.test'];
const answer = (status: number, headers: Record<string, string> = {}, ...chunks: string[]) => ({
  status,
  headers,
  body: (async function* () {
    for (const chunk of chunks) {
      yield await Promise.resolve(Buffer.from(chunk));
    }
  })(),
});

describe('the requests to photo services', () => {
  it('follow a redirect to a known host only, and leave the key behind', async () => {
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(answer(302, { location: 'https://images.photos.test/1' }))
      .mockResolvedValueOnce(answer(200, {}, 'a', 'b'));
    const { status, data } = await createPhotoNetwork(send).get('https://api.photos.test/1', {
      hosts,
      maxBytes: 2,
      signal,
      headers: { Authorization: 'secret' },
    });
    expect([status, String(data)]).toEqual([200, 'ab']);
    // Nothing but these: no name of the product, of the project or of a person.
    expect(send.mock.calls.map(([url, headers]) => [url, headers])).toEqual([
      [
        'https://api.photos.test/1',
        { 'User-Agent': 'PhotoSearchClient/1.0', Authorization: 'secret' },
      ],
      ['https://images.photos.test/1', { 'User-Agent': 'PhotoSearchClient/1.0' }],
    ]);
  });

  it.each([
    'http://127.0.0.1:4319/api/settings',
    'https://10.0.0.1/',
    'https://other.test/',
    'http://images.photos.test/1',
    'https://images.photos.test:8443/1',
    'https://user@images.photos.test/1',
    '//evil.test/1',
  ])('refuse a redirect to %s', async (location) => {
    const send = vi.fn<Send>(() => Promise.resolve(answer(301, { location })));
    await expect(
      createPhotoNetwork(send).get('https://api.photos.test/1', { hosts, maxBytes: 9, signal }),
    ).rejects.toThrow('not followed');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('end with too many redirects, too many bytes and a failure of the network', async () => {
    const get = (send: Send) =>
      createPhotoNetwork(send).get('https://api.photos.test/1', { hosts, maxBytes: 3, signal });
    const around = () => Promise.resolve(answer(307, { location: '/2' }));
    await expect(get(around)).rejects.toThrow('from one address to the next');
    for (const large of [
      () => Promise.resolve(answer(200, { 'content-length': '4' }, 'a')),
      () => Promise.resolve(answer(200, {}, 'ab', 'cd')),
    ]) {
      await expect(get(large)).rejects.toThrow('too large');
    }

    const failed = get(() => Promise.reject(new Error('getaddrinfo ENOTFOUND')));
    await expect(failed).rejects.toBeInstanceOf(PhotoRefusal);
    await expect(failed).rejects.toThrow('cannot be reached');
  });

  it('connect only to public addresses, also when the name of a known host leads elsewhere', async () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.100.1.1',
      '0.0.0.0',
      '::1',
      '::ffff:127.0.0.1',
      'fd00::1',
      'fe80::1',
    ]) {
      expect([address, isPublicAddress(address)]).toEqual([address, false]);
    }

    expect(isPublicAddress('185.15.59.240')).toBe(true);
    expect(isPublicAddress('2a02:ec80:300:ed1a::1')).toBe(true);

    const resolved = (...addresses: string[]) =>
      new Promise((resolve) => {
        publicLookup((_name, done) => {
          done(
            null,
            addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
          );
        })('images.photos.test', { all: true }, (error, found) => {
          resolve(error?.message ?? found);
        });
      });
    expect(await resolved('185.15.59.240')).toEqual([{ address: '185.15.59.240', family: 4 }]);
    expect(await resolved('185.15.59.240', '127.0.0.1')).toContain('not public');
  });
});
