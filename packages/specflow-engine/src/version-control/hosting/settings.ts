import { GitCapabilityError } from '../../git/errors';

const PROVIDERS = ['github', 'gitlab', 'none'] as const;

/** `git.hosting` of the project's configuration files (ADR 0046). */
export interface GitHostingSettings {
  /** Absent: recognised by the host. `none`: the project uses no Git host. */
  readonly provider?: (typeof PROVIDERS)[number];
  /** The web and API host, `host` or `host:port`, when it differs from the host of the remote. */
  readonly host?: string;
  /**
   * The environment variable that holds the token of a host, by exactly this host. Names only, and
   * only from the local file: which variable exists is a fact of one computer.
   */
  readonly tokenEnv?: Readonly<Record<string, string>>;
}

const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?$/u;
/** A token pasted instead of a name (mixed case) is not one. */
const VARIABLE_NAME = /^[A-Z_][A-Z0-9_]{0,199}$/u;

/** One layer. A refusal names the key and never the value: it may be a pasted token. */
export function parseHostingSettings(
  value: unknown,
  layer: 'project' | 'local',
): GitHostingSettings {
  if (value === undefined) {
    return {};
  }

  if (!isRecord(value)) {
    throw invalid('git.hosting must be an object.');
  }

  if (layer === 'project' && value.tokenEnv !== undefined) {
    throw invalid(
      'git.hosting.tokenEnv belongs in .nevo/local/config.yaml: it is a setting of one computer.',
    );
  }

  if (Object.keys(value).some((key) => !['provider', 'host', 'tokenEnv'].includes(key))) {
    throw invalid('Unsupported git.hosting key.');
  }

  const provider = PROVIDERS.find((entry) => entry === value.provider);
  if (value.provider !== undefined && provider === undefined) {
    throw invalid(`git.hosting.provider must be one of: ${PROVIDERS.join(', ')}.`);
  }

  const host = value.host === undefined ? undefined : parseHost('git.hosting.host', value.host);
  const tokenEnv = value.tokenEnv === undefined ? undefined : parseTokenEnv(value.tokenEnv);

  return {
    ...(provider !== undefined ? { provider } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(tokenEnv !== undefined ? { tokenEnv } : {}),
  };
}

/** `undefined` when no file sets anything. */
export function mergeHostingSettings(
  project: GitHostingSettings,
  local: GitHostingSettings,
): GitHostingSettings | undefined {
  const merged = { ...project, ...local };

  return Object.keys(merged).length === 0 ? undefined : merged;
}

function parseTokenEnv(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) {
    throw invalid('git.hosting.tokenEnv must map a host to the name of an environment variable.');
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, name]) => {
      const host = parseHost('A key of git.hosting.tokenEnv', key);
      if (typeof name !== 'string' || !VARIABLE_NAME.test(name)) {
        throw invalid(
          'git.hosting.tokenEnv takes the name of an environment variable (A to Z, 0 to 9, _), never a token.',
        );
      }

      return [host, name];
    }),
  );
}

function parseHost(label: string, value: unknown): string {
  const host = typeof value === 'string' ? value.toLowerCase() : '';
  if (!HOST.test(host)) {
    throw invalid(
      `${label} must be a host name such as git.example.com, without https:// or a path.`,
    );
  }

  return host;
}

function invalid(message: string): GitCapabilityError {
  return new GitCapabilityError('GIT_POLICY_INVALID', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
