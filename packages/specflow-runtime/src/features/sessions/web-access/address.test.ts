import { describe, expect, it } from 'vitest';

import { isPublicAddress, webAddressRefusal, type WebAddressChecks } from './address';

const names: Readonly<Record<string, readonly string[]>> = {
  'example.com': ['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c'],
  'xn--bcher-kva.example': ['93.184.215.14'],
  'localtest.example': ['127.0.0.1'],
  'mixed.example': ['93.184.215.14', '10.0.0.5'],
  'six.example': ['93.184.215.14', '::1'],
  'tailnet.example': ['100.101.102.103'],
  'mapped.example': ['::ffff:93.184.215.14'],
  'office.example': ['93.90.10.77'],
  'empty.example': [],
  'both.example': ['93.184.215.14'],
  'www.both.example': ['93.184.215.14'],
  'plain.example': ['93.184.215.14'],
  'www.plain.example': ['192.168.0.7'],
  'bare.example': ['127.0.0.1'],
  'www.bare.example': ['93.184.215.14'],
};
const checks: WebAddressChecks = {
  resolve: (hostname) => {
    const addresses = names[hostname];

    return addresses ? Promise.resolve(addresses) : Promise.reject(new Error('ENOTFOUND'));
  },
  localNetworks: () => ['93.90.10.12/24', '2a02:a310:1:2::5/64', '127.0.0.1/8', 'bad/0'],
};
const refusal = (address: unknown) => webAddressRefusal(address, checks);

describe('the address of a page an agent wants to read', () => {
  it.each([
    'https://example.com/',
    'http://example.com:8080/docs?q=1#part',
    'https://EXAMPLE.com./',
    'https://bücher.example/',
    'https://93.184.215.14/',
    'https://[2606:2800:21f:cb07:6820:80da:af6b:8b2c]/',
    'https://both.example/',
    'https://www.both.example/',
    'https://100.63.255.255/',
    'https://172.32.0.1/',
  ])('is public: %s', async (address) => {
    expect(await refusal(address)).toBeUndefined();
  });

  it.each([
    // This computer, in every notation of an IPv4 address.
    'http://127.0.0.1:4319/',
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0x7f.0.0.1/',
    'http://0177.0.0.1/',
    'http://127.0.0.1./',
    'http://%31%32%37.0.0.1/',
    'http://127。0。0。1/',
    'http://0/',
    'http://0.0.0.0/',
    // Private, shared (a tailnet), link-local, benchmark, multicast and reserved networks.
    'http://10.1.2.3/',
    'http://100.64.0.1/',
    'http://100.127.255.254/',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.0.1/',
    'http://198.18.0.1/',
    'http://224.0.0.1/',
    'http://255.255.255.255/',
    // IPv6: unspecified, loopback, private, link-local, and an IPv4 address inside.
    'http://[::]/',
    'http://[::1]/',
    'http://[0:0:0:0:0:0:0:1]/',
    'http://[fd7a:115c:a1e0::1]/',
    'http://[fe80::1]/',
    'http://[ff02::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[::127.0.0.1]/',
    'http://[64:ff9b::7f00:1]/',
    'http://[2002:7f00:1::]/',
    'http://[2001:0:7f00:1::]/',
    // Names of this computer and its network, with and without a trailing dot.
    'http://localhost/',
    'http://LOCALHOST./',
    'http://app.localhost/',
    'http://printer.local/',
    'http://printer.local./',
    'http://vault.internal/',
    'http://router/',
    // Names that lead there, also with one address of several.
    'https://localtest.example/',
    'https://mixed.example/',
    'https://six.example/',
    'https://tailnet.example/',
    'https://mapped.example/',
    // Names whose variant with or without `www.` leads there.
    'https://plain.example/',
    'https://www.bare.example/',
    // A public address of the network this computer is in.
    'https://93.90.10.1/',
    'https://office.example/',
    'https://[2a02:a310:1:2::9]/',
  ])('leads to this computer or its network: %s', async (address) => {
    expect(await refusal(address)).toMatch(/this computer or a private network/u);
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/',
    'data:text/html,hello',
    'javascript:alert(1)',
    'view-source:https://example.com/',
    'ws://example.com/',
    'example.com',
    '//example.com/',
    'https:example.com',
    'https:///example.com',
    'https://user:secret@example.com/',
    'https://example.com@127.0.0.1/',
    'https://example.com\\@127.0.0.1/',
    'https://example.com/a b',
    ' https://example.com/',
    'https://example.com/\n',
    'https://256.256.256.256/',
    'https://[::1/',
    `https://example.com/${'a'.repeat(9_000)}`,
    '',
    undefined,
    { url: 'https://example.com/' },
  ])('is not the address of a page: %s', async (address) => {
    expect(await refusal(address)).toMatch(/only a full http or https address/u);
  });

  it.each(['https://unknown.example/', 'https://empty.example/'])(
    'cannot be checked without an address of its name: %s',
    async (address) => {
      expect(await refusal(address)).toMatch(/could not be resolved/u);
    },
  );
});

it('judges one address by the same rule', () => {
  const judged = [
    '93.184.215.14',
    '2606:2800:21f:cb07:6820:80da:af6b:8b2c',
    '93.90.10.77',
    '10.0.0.5',
    '::1',
  ];
  expect(judged.map((address) => isPublicAddress(address, checks))).toEqual([
    true,
    true,
    false,
    false,
    false,
  ]);
});
