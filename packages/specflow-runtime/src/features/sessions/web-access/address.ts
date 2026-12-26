import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

/**
 * Whether a page an agent wants to read is on the public web, judged before the request leaves this
 * computer: a page may never be a way to a service of this computer or of its network.
 *
 * It judges the address as given and every address its name has now, with and without `www.`: a
 * provider may follow a redirect between the two by itself. It does not see the request, so a name
 * that changes in between is not caught here.
 */

/** What the check asks the computer for; a test gives its own. */
export interface WebAddressChecks {
  resolve(hostname: string): Promise<readonly string[]>;
  /** The networks this computer is in, as `address/prefix`. */
  localNetworks: () => readonly string[];
}

const computer: WebAddressChecks = {
  resolve: async (hostname) =>
    (await lookup(hostname, { all: true, verbatim: true })).map(({ address }) => address),
  localNetworks: () =>
    Object.values(networkInterfaces()).flatMap((addresses) =>
      (addresses ?? []).flatMap(({ cidr }) => (cidr ? [cidr] : [])),
    ),
};

const RESOLVE_TIMEOUT_MS = 5_000;
const MAX_ADDRESS_LENGTH = 8_192;

/** The special-purpose networks of IPv4 (IANA), multicast and the shared range of tailnets included. */
const reservedIpv4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
];
/** Inside `2000::/3`, the only public range of IPv6: tunnels that carry an IPv4 address, documentation. */
const reservedIpv6: readonly (readonly [string, number])[] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];
const reserved = new BlockList();
for (const [network, prefix] of reservedIpv4) {
  reserved.addSubnet(network, prefix, 'ipv4');
}

for (const [network, prefix] of reservedIpv6) {
  reserved.addSubnet(network, prefix, 'ipv6');
}

const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');

/** Names that mean this computer or its network, whatever a resolver answers for them. */
const localNames = ['localhost', 'local', 'internal', 'lan', 'home.arpa'];

const NOT_PUBLIC =
  'SpecFlow did not open this address: it leads to this computer or a private network. Only public web pages can be read.';
const UNRESOLVED =
  'SpecFlow did not open this address: its name could not be resolved, so it could not be checked. Check the address or use another page.';
const NOT_A_PAGE =
  'SpecFlow did not open this address: only a full http or https address without a user name or password can be read.';

/** Why the agent may not read the page at `address`, in words for the agent; `undefined`: it may. */
export async function webAddressRefusal(
  address: unknown,
  checks: WebAddressChecks = computer,
): Promise<string | undefined> {
  const hostname = webHostname(address);
  if (hostname === undefined) {
    return NOT_A_PAGE;
  }

  const literal = hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;
  const own = ownNetworks(checks.localNetworks());
  if (isIP(literal)) {
    return isPublic(literal, own) ? undefined : NOT_PUBLIC;
  }

  if (
    !hostname.includes('.') ||
    localNames.some((name) => hostname === name || hostname.endsWith(`.${name}`))
  ) {
    return NOT_PUBLIC;
  }

  const [addresses, counterpart] = await Promise.all([
    resolved(hostname, checks),
    resolved(hostname.startsWith('www.') ? hostname.slice(4) : `www.${hostname}`, checks),
  ]);
  if (addresses.length === 0) {
    return UNRESOLVED;
  }

  return [...addresses, ...counterpart].every((found) => isPublic(found, own))
    ? undefined
    : NOT_PUBLIC;
}

/**
 * The host of an http(s) address, as a browser reads it: `URL` turns every notation of an IPv4
 * address into four decimal numbers. What two readers could read differently is no address here.
 */
function webHostname(address: unknown): string | undefined {
  if (
    typeof address !== 'string' ||
    address.length > MAX_ADDRESS_LENGTH ||
    !/^https?:\/\/[^/]/iu.test(address) ||
    /[\\\s\p{Cc}]/u.test(address) ||
    !URL.canParse(address)
  ) {
    return undefined;
  }

  const { protocol, username, password, hostname } = new URL(address);
  const host = hostname.replace(/\.$/u, '');

  return (protocol === 'http:' || protocol === 'https:') && !username && !password && host
    ? host
    : undefined;
}

async function resolved(hostname: string, checks: WebAddressChecks): Promise<readonly string[]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      checks.resolve(hostname),
      new Promise<readonly string[]>((resolve) => {
        timer = setTimeout(resolve, RESOLVE_TIMEOUT_MS, []);
      }),
    ]);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether an address a name has now is on the public web, and not in a network of this computer. For
 * a request of the Runtime itself, which connects to exactly the address it asked about.
 */
export const isPublicAddress = (
  address: string,
  { localNetworks }: Pick<WebAddressChecks, 'localNetworks'> = computer,
): boolean => isPublic(address, ownNetworks(localNetworks()));

function isPublic(address: string, own: BlockList): boolean {
  const version = isIP(address);
  if (version === 4) {
    return !reserved.check(address, 'ipv4') && !own.check(address, 'ipv4');
  }

  // Everything outside `2000::/3` is refused, so an IPv4 address inside `::ffff:0:0/96` or
  // `64:ff9b::/96` needs no reading of its own.
  return (
    version === 6 &&
    publicIpv6.check(address, 'ipv6') &&
    !reserved.check(address, 'ipv6') &&
    !own.check(address, 'ipv6')
  );
}

/** The networks this computer is in: a public address of its own network is not a public page. */
function ownNetworks(networks: readonly string[]): BlockList {
  const own = new BlockList();
  for (const network of networks) {
    const [address = '', prefix] = network.split('/');
    const version = isIP(address);
    if (version && Number(prefix) > 0) {
      own.addSubnet(address, Number(prefix), version === 4 ? 'ipv4' : 'ipv6');
    }
  }

  return own;
}
