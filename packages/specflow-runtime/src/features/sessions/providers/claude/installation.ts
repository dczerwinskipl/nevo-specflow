import { lstat, readFile } from 'node:fs/promises';
import { createHash, scrypt } from 'node:crypto';
import { join, resolve, isAbsolute } from 'node:path';
import { WINDOWS_BASE_ENVIRONMENT, type ProviderEnvironment } from '../process';
import { SessionError } from '../../errors';

import { claudeExecutableHash } from './identity-hash';
import { claudeRegistryPolicy } from './registry';

interface Files {
  stat(path: string): Promise<{
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
    size: number;
  }>;
  read(path: string): Promise<Buffer>;
  /** The executable's sha256; production caches it by the file's identity (`identity-hash.ts`). */
  hash(path: string): Promise<string>;
}
const files: Files = {
  stat: lstat,
  read: readFile,
  hash: claudeExecutableHash,
};

/** The last access token's fingerprint: scrypt is costly, so the same token is not derived again. */
let lastFingerprint: { readonly token: string; readonly fingerprint: Promise<string> } | undefined;

/** The authentication fingerprint of an access token: scrypt, off the event loop. */
export function authenticationFingerprintOf(token: string): Promise<string> {
  if (lastFingerprint?.token !== token) {
    const fingerprint = new Promise<string>((resolve, reject) => {
      scrypt(token, 'nevo:claude:auth-fingerprint', 32, (error, key) => {
        if (error) {
          reject(error);
        } else {
          resolve(key.toString('hex'));
        }
      });
    });
    lastFingerprint = { token, fingerprint };
    fingerprint.catch(() => {
      if (lastFingerprint?.fingerprint === fingerprint) {
        lastFingerprint = undefined;
      }
    });
  }

  return lastFingerprint.fingerprint;
}

const CLAUDE_CONFIG_MAX_BYTES = 16 * 1024 * 1024;
const CLAUDE_CREDENTIALS_MAX_BYTES = 256 * 1024;
const BASE_UNAVAILABLE =
  'Claude installation, authentication source or managed policy is outside the supported configuration';

function unavailable(detail?: string): never {
  throw new SessionError(
    'PROVIDER_UNAVAILABLE',
    detail ? `${BASE_UNAVAILABLE}: ${detail}.` : `${BASE_UNAVAILABLE}.`,
  );
}

function record(value: unknown, detail?: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return unavailable(detail);
  }

  return value as Record<string, unknown>;
}

/** No provider execution before these checks. Dependencies are explicit for policy
 * tests; production always uses native file inspection and the fixed registry helper.
 * Never return credentials or native account metadata to a descriptor or diagnostics.
 */
export async function inspectClaudeInstallation(
  options: {
    /** The one executable discovery resolved and verified (`claudeExecutable`). */
    executable: string;
    workspace: string;
    environment: ProviderEnvironment;
    signal: AbortSignal;
  },
  dependencies: {
    platform?: NodeJS.Platform;
    files?: Files;
    registryAbsent?: () => Promise<boolean>;
    now?: () => number;
  } = {},
) {
  const io = dependencies.files ?? files;
  if ((dependencies.platform ?? process.platform) !== 'win32') {
    unavailable('Windows host is required');
  }

  const env = options.environment.values;
  const home = env.USERPROFILE;
  if (!home || !isAbsolute(home) || !isAbsolute(options.workspace)) {
    unavailable('absolute home and workspace paths are required');
  }

  // This adapter supports only the default first-party OAuth source. Unknown
  // additions must not accidentally enable a helper, gateway, alternate profile or FD auth.
  if (
    Object.keys(env).some(
      (key) => ![...WINDOWS_BASE_ENVIRONMENT, 'CLAUDE_CODE_DISABLE_BACKGROUND_TASKS'].includes(key),
    )
  ) {
    unavailable('unsupported environment variables are present');
  }

  if (
    env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS !== undefined &&
    env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS !== '1'
  ) {
    unavailable('CLAUDE_CODE_DISABLE_BACKGROUND_TASKS must be 1 when set');
  }

  const executable = options.executable;
  if (!isAbsolute(executable)) {
    unavailable('executable path must be absolute');
  }

  async function absent(path: string, label: string) {
    let exists = true;
    try {
      await io.stat(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        exists = false;
      } else {
        unavailable(`could not verify absence of ${label}`);
      }
    }

    if (exists) {
      unavailable(`${label} is present`);
    }
  }

  async function regular(path: string, max: number, label: string) {
    const stat = await io.stat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      unavailable(`${label} is not a regular file`);
    }

    if (stat.size > max) {
      unavailable(`${label} exceeds size limit (${stat.size} > ${max} bytes)`);
    }
  }

  async function json(path: string, maxBytes: number, label: string) {
    await regular(path, maxBytes, label);
    const bytes = await io.read(path);
    if (bytes.length > maxBytes) {
      unavailable(`${label} exceeds size limit (${bytes.length} > ${maxBytes} bytes)`);
    }

    return record(JSON.parse(bytes.toString('utf8')), `${label} must be a JSON object`);
  }

  try {
    options.signal.throwIfAborted();
    await regular(executable, 512 * 1024 * 1024, 'Claude executable');
    const sha256 = await io.hash(executable);
    if (!/^[a-f0-9]{64}$/.test(sha256)) {
      unavailable('Claude executable hash is invalid');
    }

    const configDirectory = join(home, '.claude');
    const directory = await io.stat(configDirectory);
    if (!directory.isDirectory() || directory.isSymbolicLink()) {
      unavailable('~/.claude directory is missing or a symbolic link');
    }

    const managed = 'C:\\Program Files\\ClaudeCode';
    let parent: Awaited<ReturnType<Files['stat']>> | undefined;
    try {
      parent = await io.stat(managed);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        unavailable('could not inspect managed ClaudeCode directory');
      }
    }

    if (parent && (!parent.isDirectory() || parent.isSymbolicLink())) {
      unavailable('managed ClaudeCode directory is not a regular directory');
    }

    for (const [path, label] of [
      [join(managed, 'managed-settings.json'), 'managed-settings.json'],
      [join(managed, 'managed-settings.d'), 'managed-settings.d'],
      [join(managed, 'managed-mcp.json'), 'managed-mcp.json'],
      [join(configDirectory, 'remote-settings.json'), 'remote-settings.json'],
      [join(configDirectory, '.config.json'), '~/.claude/.config.json'],
      [
        join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'Anthropic'),
        'AppData Anthropic directory',
      ],
      [resolve(options.workspace, '/home/claude/.claude/remote/.api_key'), 'remote .api_key'],
      [
        resolve(options.workspace, '/home/claude/.claude/remote/.oauth_token'),
        'remote .oauth_token',
      ],
    ] as const) {
      await absent(path, label);
    }

    if (dependencies.registryAbsent) {
      if (!(await dependencies.registryAbsent())) {
        unavailable('Windows registry policy is present');
      }
    } else {
      // Cached with the executable's identity; a transient failure is retried (registry.ts).
      if ((await claudeRegistryPolicy.read(options.environment, sha256)) !== 'absent') {
        unavailable('Windows registry policy check failed or policy is present');
      }
    }

    const config = await json(
      join(home, '.claude.json'),
      CLAUDE_CONFIG_MAX_BYTES,
      '~/.claude.json',
    );
    if (config.primaryApiKey != null && config.primaryApiKey !== '') {
      unavailable('~/.claude.json primaryApiKey is set');
    }

    if (
      record(config.cachedGrowthBookFeatures ?? {}, 'cachedGrowthBookFeatures')
        .tengu_windows_credman === true
    ) {
      unavailable('~/.claude.json enables tengu_windows_credman');
    }

    const account = record(config.oauthAccount, '~/.claude.json oauthAccount is missing');
    if (typeof account.accountUuid !== 'string' || !/^[0-9a-f-]{36}$/i.test(account.accountUuid)) {
      unavailable('~/.claude.json oauthAccount.accountUuid is missing or invalid');
    }

    const credentials = record(
      (
        await json(
          join(configDirectory, '.credentials.json'),
          CLAUDE_CREDENTIALS_MAX_BYTES,
          '~/.claude/.credentials.json',
        )
      ).claudeAiOauth,
      '~/.claude/.credentials.json claudeAiOauth is missing',
    );
    if (
      (credentials.subscriptionType !== 'pro' && credentials.subscriptionType !== 'max') ||
      typeof credentials.accessToken !== 'string' ||
      !credentials.accessToken ||
      credentials.accessToken.length > 32768 ||
      typeof credentials.expiresAt !== 'number' ||
      credentials.expiresAt <= (dependencies.now?.() ?? Date.now()) + 60000 ||
      !Array.isArray(credentials.scopes) ||
      !credentials.scopes.includes('user:inference')
    ) {
      throw new SessionError(
        'PROVIDER_AUTH_REQUIRED',
        'Claude requires an active personal Pro or Max CLI login for this supported configuration.',
      );
    }

    options.signal.throwIfAborted();
    const authenticationFingerprint = await authenticationFingerprintOf(credentials.accessToken);

    return {
      executable,
      sha256,
      platform: 'win32' as const,
      architecture: 'x64' as const,
      authenticationFingerprint,
      fingerprint: createHash('sha256')
        .update(
          JSON.stringify({
            executable,
            sha256,
            account: account.accountUuid,
            authentication: {
              fingerprint: authenticationFingerprint,
              subscriptionType: credentials.subscriptionType,
              scopes: credentials.scopes,
            },
            environment: env,
            workspace: options.workspace,
            protocolProfile: 'claude-stream-json-v1',
          }),
        )
        .digest('hex'),
      accountScope: createHash('sha256').update(account.accountUuid).digest('hex'),
      secrets: [
        credentials.accessToken,
        ...(typeof credentials.refreshToken === 'string' ? [credentials.refreshToken] : []),
      ],
    };
  } catch (error) {
    if (error instanceof SessionError) {
      throw error;
    }

    return unavailable('could not inspect Claude installation or credentials');
  }
}
