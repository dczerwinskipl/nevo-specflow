import { isWritingSessionMode, type ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { isAbsolute } from 'node:path';
import { SessionError } from '../../errors';
import { ProviderTitles } from '../titles';
import type { SessionDriver, Invocation } from '../driver';
import type { MeasurementFact } from '../../persistence/protocol';
import { ProviderTimeouts } from '../driver';
import {
  createInvocationScope,
  launchOwnedProcess,
  projectProviderEnvironment,
  withRuntimeEntries,
  type ProviderEnvironment,
} from '../process';
import { claudeLoss, createClaudeOperation } from './operation';
import { productCliGuard, withAbsolutePath } from './cli-path';
import { inspectClaudeInstallation } from './installation';
import {
  classifyProviderInstallation,
  compatibilityForExecution,
  executableCompatibility,
} from '../compatibility/catalogue';
import { admitProvider } from '../compatibility/admission';
import { probeClaude } from './probe';
import { ProviderUnavailableError, installationUnavailable } from '../unavailable';
import {
  createExecutableLocator,
  executableFields,
  withExecutableFields,
  type ExecutableResolution,
} from '../executable';
import { claudeExecutable } from './executable';
import {
  ClaudeRestrictionError,
  claudeArguments,
  claudeModels,
  verifyClaudeInit,
  verifyClaudeStatus,
  claudeVersion,
} from './discovery';
import { claudeMode, claudeModes } from './modes';
import { offeredArtifactTools } from '../../turn-artifacts/tools';
import { shortenClaudeToolResult } from './tool-results';
import { createProviderAuthentication } from '../authentication';
import { claudeRegistryPolicy } from './registry';
import { claudeLimitHasRoom } from './protocol';
import { ClaudeUsageUnsupported, readClaudeLimits } from './telemetry';

import type { ProviderCompatibilityOverrides } from '../../configuration';

/** How long a probe's answer is kept while the installation's identity stays the same. */
export const CLAUDE_PROBE_REFRESH_MS = 15 * 60_000;
/**
 * How long after a check of one native mode failed that mode alone is checked again, on the next read or
 * Turn; each further failure doubles it, so a mode this CLI does not have costs few processes.
 */
export const CLAUDE_MODE_RETRY_MS = 60_000;
/** The time that check alone may take: nothing but a Turn in that mode waits for it. */
const CLAUDE_MODE_RETRY_LIMIT_MS = 15_000;
/** How often a catalogue read starts a background check of the installation's identity. */
export const CLAUDE_REVALIDATE_MS = 30_000;

/** Why a check failed, for the log: a classified message, else only the kind of the error. */
function failureOf(error: unknown): string {
  if (error instanceof ProviderUnavailableError) {
    return `${error.reasonCode}: ${error.message}`;
  }

  if (error instanceof SessionError) {
    return `${error.code}: ${error.message}`;
  }

  const { name, code } = error as { readonly name?: unknown; readonly code?: unknown };

  return [name, code].filter((part) => typeof part === 'string').join(' ') || 'unknown error';
}

export function createClaudeDriver(
  options: {
    workspace: string;
    temporaryRoot: string;
    executable?: string;
    compatibility?: ProviderCompatibilityOverrides;
    environment?: ProviderEnvironment;
    managedWrites?: boolean;
    defaultModeId?: string;
    /** The Runtime log: why SpecFlow stopped a Claude process for output it does not support. */
    logRejection?: (reason: string) => void;
    /** The Runtime log: a Claude frame SpecFlow does not know was ignored (its kind only). */
    logIgnored?: (kind: string) => void;
    /** The Runtime log: the check of one native mode failed (its id and a reason without native output). */
    logModeFailure?: (modeId: string, reason: string) => void;
    /** The Runtime log: built-in plugins reported by Claude at system/init (names only). */
    logBuiltinPlugins?: (plugins: readonly string[], version?: string) => void;
  },
  dependencies: {
    inspect?: (
      signal: AbortSignal,
    ) => Promise<Awaited<ReturnType<typeof inspectClaudeInstallation>>>;
    probe?: typeof probeClaude;
    readLimits?: typeof readClaudeLimits;
    /** Test seam: the clock the probe's age is judged by. */
    now?: () => number;
  } = {},
): SessionDriver {
  const now = dependencies.now ?? Date.now;
  const baseEnvironment = options.environment ?? projectProviderEnvironment({ host: process.env });
  const environment: ProviderEnvironment = {
    // Without empty or relative PATH entries: Claude's shell never resolves a bare command (the
    // product CLI included) against its current directory, so allowlisted calls can be trusted.
    values: Object.freeze({
      ...withAbsolutePath(baseEnvironment.values, process.platform),
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    }),
    sources: Object.freeze({
      ...baseEnvironment.sources,
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: 'configured',
    }),
  };
  let descriptor: ProviderDescriptor = {
    providerId: 'claude',
    title: ProviderTitles.claude,
    readiness: 'unknown',
    capabilities: {
      questions: true,
      permissions: options.managedWrites === true,
      cancel: true,
      resume: true,
      modelOverride: true,
      effortOverride: true,
    },
    models: [],
    modes: ['read-only'],
  };
  let checkedAt = 0;
  let scope = '';
  let discovery: Promise<ProviderDescriptor> | undefined;
  /** A discovery ran to its end once (ready or not): later reads serve its result at once. */
  let discovered = false;
  /** When the last background revalidation started (it reads the installation, never awaited). */
  let revalidatedAt = 0;
  /** Aborted by `close`: every discovery (and the probe processes it runs) stops with it. */
  const closing = new AbortController();
  const locator = createExecutableLocator(claudeExecutable, {
    ...(options.executable !== undefined ? { configured: options.executable } : {}),
    environment,
    workspace: options.workspace,
    ...executableCompatibility('claude'),
  });
  /** The executable the last inspection ran; kept on the descriptor when a later check fails. */
  let resolution: ExecutableResolution | undefined;
  const inspect =
    dependencies.inspect ??
    (async (signal: AbortSignal) => {
      resolution = undefined;
      const found = await locator.resolve(signal);
      resolution = found;

      return inspectClaudeInstallation({
        ...options,
        executable: found.path,
        environment,
        signal,
      }).catch(installationUnavailable);
    });
  const probe = dependencies.probe ?? probeClaude;
  let checkedFingerprint = '';
  /** The executable of the last successful check: a later login renewal keeps it. */
  let checkedExecutable = '';
  /** The installation of the last successful check: what an automatic limits read runs. */
  let checkedInstallation: Awaited<ReturnType<typeof inspect>> | undefined;
  const authentication = createProviderAuthentication();
  const modeModels = new Map<string, ProviderDescriptor['models']>();
  let retrying: Promise<void> | undefined;
  /** The modes whose last check failed, and when they are checked again. */
  let retry:
    | { readonly modeIds: ReadonlySet<string>; readonly at: number; readonly delay: number }
    | undefined;
  /** The executable that does not answer the experimental usage read (until it changes). */
  let usageUnsupported: string | undefined;
  function invalidate(
    error?: unknown,
    authenticationFingerprint?: string,
    source: 'discovery' | 'operation' = 'discovery',
  ) {
    if (!error && descriptor.compatibility?.classification === 'unsupported') {
      return;
    }

    const reasonCode =
      error instanceof ProviderUnavailableError
        ? error.reasonCode
        : error instanceof SessionError && error.code === 'PROVIDER_AUTH_REQUIRED'
          ? 'AUTHENTICATION_REQUIRED'
          : error instanceof SessionError
            ? 'INSTALLATION_UNAVAILABLE'
            : 'PROBE_FAILED';
    if (reasonCode === 'AUTHENTICATION_REQUIRED' && authenticationFingerprint) {
      const current = authentication.reject(authenticationFingerprint);
      if (source === 'operation' && !current) {
        return;
      }
    }

    checkedAt = 0;
    scope = '';
    modeModels.clear();
    descriptor = {
      ...withExecutableFields(descriptor, executableFields(claudeExecutable, resolution, error)),
      models: [],
      readiness:
        reasonCode === 'AUTHENTICATION_REQUIRED' ? 'authenticationRequired' : 'unavailable',
      reasonCode,
      reason:
        error instanceof SessionError ? error.message : 'Claude availability must be rechecked.',
    };
    delete descriptor.compatibility;
    if (
      ['PROTOCOL_UNSUPPORTED', 'RESTRICTION_UNSUPPORTED', 'KNOWN_INCOMPATIBILITY'].includes(
        reasonCode,
      )
    ) {
      descriptor.compatibility = {
        classification: 'unsupported',
        protocolProfile: 'claude-stream-json-v1',
      };
    }
  }

  function requireAuthentication(fingerprint: string) {
    if (!authentication.isRejected(fingerprint)) {
      return;
    }

    const error = new SessionError(
      'PROVIDER_AUTH_REQUIRED',
      'Sign in again using the Claude CLI, then recheck provider availability.',
    );
    invalidate(error, fingerprint);

    throw error;
  }

  const retryOf = (modeIds: ReadonlySet<string>, delay: number): typeof retry =>
    modeIds.size > 0 ? { modeIds, at: now() + delay, delay } : undefined;

  /**
   * The catalogue read (probe policy, see the provider reference): the first read after start
   * waits for the first discovery (the Runtime starts it eagerly); every later read returns the last
   * known descriptor at once and, at most every {@link CLAUDE_REVALIDATE_MS}, revalidates in the
   * background: the installation is read again (its executable hash is cached by identity) and the
   * CLI is probed again only when that identity changed, the last probe is older than
   * {@link CLAUDE_PROBE_REFRESH_MS}, or the descriptor was invalidated (a Turn launch found the
   * installation changed or broken). A native mode whose check failed is checked again on its own
   * ({@link CLAUDE_MODE_RETRY_MS}). `recheck` (the owner's Check again) probes now and is awaited.
   */
  async function refresh(
    signal: AbortSignal,
    refreshOptions: { recheck?: boolean } = {},
  ): Promise<ProviderDescriptor> {
    if (refreshOptions.recheck) {
      if (!discovery) {
        locator.forget();
        claudeRegistryPolicy.forget();
        checkedAt = 0;
      }

      return discover(signal);
    }

    if (!discovered) {
      return discover(signal);
    }

    if (
      !closing.signal.aborted &&
      !discovery &&
      (checkedAt === 0 || now() - revalidatedAt >= CLAUDE_REVALIDATE_MS)
    ) {
      revalidatedAt = now();
      // Never awaited: its outcome is the next read's descriptor.
      void discover(AbortSignal.timeout(ProviderTimeouts.discoveryMs)).catch(() => undefined);
    }

    return structuredClone(descriptor);
  }

  type Probed = Awaited<ReturnType<typeof probe>>;
  type ProviderModes = NonNullable<ProviderDescriptor['providerModes']>;

  /**
   * Checks native modes, each on its own: one that fails is unavailable and the others stay usable.
   * Rejects only when the login was refused.
   */
  async function checkModes(
    modes: readonly (typeof claudeModes)[number][],
    installation: Awaited<ReturnType<typeof inspect>>,
    base: Probed,
    signal: AbortSignal,
  ): Promise<{
    readonly modes: ProviderModes;
    readonly models: ReadonlyMap<string, ProviderDescriptor['models']>;
    readonly failed: ReadonlySet<string>;
  }> {
    const identity = { ...installation, providerId: 'claude' };
    const models = new Map<string, ProviderDescriptor['models']>();
    const failed = new Set<string>();
    const providerModes: ProviderModes = [];
    let authenticationFailure: SessionError | undefined;
    // At most two CLI probes run together; avoid serial startup latency
    // while retaining a fixed process bound and deterministic catalogue order.
    for (let offset = 0; offset < modes.length; offset += 2) {
      const checkedModes = await Promise.all(
        modes.slice(offset, offset + 2).map(async (mode) => {
          let reason: string | undefined;
          let modeCompatibility = compatibilityForExecution(
            classifyProviderInstallation({ ...identity, ...base }),
            mode.mode,
          ).classification;
          if (isWritingSessionMode(mode.mode)) {
            if (!options.managedWrites) {
              reason = 'Managed workspace execution is unavailable.';
            } else {
              try {
                const native = await probe({
                  ...installation,
                  workspace: options.workspace,
                  temporaryRoot: options.temporaryRoot,
                  environment,
                  signal,
                  ...(options.logIgnored ? { onIgnored: options.logIgnored } : {}),
                  selection: {
                    providerId: 'claude',
                    mode: mode.mode,
                    providerModeId: mode.modeId,
                  },
                });
                const compatible = compatibilityForExecution(
                  classifyProviderInstallation({ ...identity, ...native }),
                  mode.mode,
                );
                modeCompatibility = compatible.classification;
                const admitted = admitProvider(compatible, {
                  configured: true,
                  authenticated: true,
                  executionPolicyChecked: true,
                  protocolVerified: true,
                  executionMode: mode.mode,
                  managedEffectsAvailable: options.managedWrites,
                });
                if (!admitted.allowed) {
                  throw new ProviderUnavailableError(
                    'KNOWN_INCOMPATIBILITY',
                    'Native mode admission failed.',
                  );
                }

                models.set(mode.modeId, native.models);
              } catch (error) {
                if (error instanceof SessionError && error.code === 'PROVIDER_AUTH_REQUIRED') {
                  authenticationFailure = error;
                }

                failed.add(mode.modeId);
                if (!closing.signal.aborted) {
                  options.logModeFailure?.(mode.modeId, failureOf(error));
                }

                reason = 'The installed Claude could not initialize this native mode.';
              }
            }
          }

          return {
            ...mode,
            compatibility: modeCompatibility,
            readiness: reason ? ('unavailable' as const) : ('ready' as const),
            ...(reason ? { reason } : {}),
          };
        }),
      );
      if (authenticationFailure) {
        throw authenticationFailure;
      }

      providerModes.push(...checkedModes);
    }

    return { modes: providerModes, models, failed };
  }

  /** A mode that runs only some models names them, so a client offers no pair `validate` would refuse. */
  const withModelIds = (
    modes: ProviderModes,
    models: ReadonlyMap<string, ProviderDescriptor['models']>,
    all: ProviderDescriptor['models'],
  ): ProviderModes =>
    modes.map((mode) => {
      const runs = models.get(mode.modeId);

      return runs && runs.length !== all.length
        ? { ...mode, modelIds: runs.map((model) => model.modelId) }
        : mode;
    });

  /**
   * Starts the check of the modes that failed once it is due, one at a time and never awaited here:
   * whatever becomes of it, the modes that work stay ready. Only a refused login counts for all.
   */
  function retryModes(installation: Awaited<ReturnType<typeof inspect>>): void {
    if (!retry || now() < retry.at || retrying || closing.signal.aborted) {
      return;
    }

    const { modeIds, delay } = retry;
    const checked = checkedAt;
    const { models: all, compatibility } = descriptor;
    const version = compatibility?.version;
    retrying = checkModes(
      claudeModes.filter((mode) => modeIds.has(mode.modeId)),
      installation,
      { models: all, ...(version ? { version } : {}) },
      AbortSignal.any([closing.signal, AbortSignal.timeout(CLAUDE_MODE_RETRY_LIMIT_MS)]),
    )
      .then(
        (again) => {
          // A whole check, or a refusal, meanwhile says more.
          if (checkedAt !== checked) {
            return;
          }

          for (const [mode, models] of again.models) {
            modeModels.set(mode, models);
          }

          const renewed = withModelIds(again.modes, again.models, all);
          descriptor = {
            ...descriptor,
            providerModes: (descriptor.providerModes ?? []).map(
              (mode) => renewed.find((entry) => entry.modeId === mode.modeId) ?? mode,
            ),
          };
          retry = retryOf(again.failed, delay * 2);
        },
        (error: unknown) => {
          if (checkedAt === checked) {
            invalidate(error, installation.authenticationFingerprint);
          }
        },
      )
      .finally(() => {
        retrying = undefined;
      });
  }

  /** A Turn in a mode that is being checked again waits for the answer; no other Turn does. */
  async function retriedMode(selection: Invocation['selection']): Promise<void> {
    if (!modeModels.has(claudeMode(selection).modeId)) {
      await retrying;
    }
  }

  /** One discovery at a time; a caller during one waits for it. */
  async function discover(signal: AbortSignal): Promise<ProviderDescriptor> {
    discovery ??= (async () => {
      const boundedSignal = AbortSignal.any([
        signal,
        closing.signal,
        AbortSignal.timeout(ProviderTimeouts.discoveryMs),
      ]);
      let inspectedAuthentication: string | undefined;
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          inspectedAuthentication = undefined;
          const installation = await inspect(boundedSignal);
          inspectedAuthentication = installation.authenticationFingerprint;
          requireAuthentication(installation.authenticationFingerprint);
          if (
            installation.fingerprint === checkedFingerprint &&
            now() - checkedAt < CLAUDE_PROBE_REFRESH_MS
          ) {
            retryModes(installation);

            return structuredClone(descriptor);
          }

          const identity = { ...installation, providerId: 'claude' };
          const known = classifyProviderInstallation(identity);
          if (known.classification === 'unsupported') {
            throw new ProviderUnavailableError('KNOWN_INCOMPATIBILITY', known.reason);
          }

          const result = await probe({
            ...installation,
            workspace: options.workspace,
            temporaryRoot: options.temporaryRoot,
            environment,
            signal: boundedSignal,
            ...(options.logIgnored ? { onIgnored: options.logIgnored } : {}),
          });
          const checked = await checkModes(claudeModes, installation, result, boundedSignal);

          inspectedAuthentication = undefined;
          const after = await inspect(boundedSignal);
          if (after.fingerprint !== installation.fingerprint) {
            continue;
          }

          requireAuthentication(installation.authenticationFingerprint);
          const compatibility = classifyProviderInstallation({ ...identity, ...result });
          const admission = admitProvider(compatibility, {
            configured: true,
            authenticated: true,
            executionPolicyChecked: true,
            protocolVerified: true,
            executionMode: 'read-only',
          });
          if (!admission.allowed) {
            throw new ProviderUnavailableError('KNOWN_INCOMPATIBILITY', admission.reason!);
          }

          descriptor = {
            ...withExecutableFields(descriptor, executableFields(claudeExecutable, resolution)),
            models: result.models,
            readiness: 'ready',
            compatibility: {
              classification: compatibility.classification,
              protocolProfile: 'claude-stream-json-v1',
              ...(result.version ? { version: result.version } : {}),
              ...(options.compatibility ? { overrides: options.compatibility } : {}),
            },
            providerModes: withModelIds(checked.modes, checked.models, result.models),
            ...(options.defaultModeId !== undefined
              ? { defaultModeId: options.defaultModeId }
              : options.managedWrites
                ? {}
                : { defaultModeId: 'plan' }),
            modes: options.managedWrites
              ? ['read-only', 'workspace-write', 'unrestricted']
              : ['read-only'],
          };
          modeModels.clear();
          modeModels.set('plan', result.models);
          retry = retryOf(checked.failed, CLAUDE_MODE_RETRY_MS);
          for (const [mode, models] of checked.models) {
            modeModels.set(mode, models);
          }

          delete descriptor.reason;
          delete descriptor.reasonCode;
          checkedFingerprint = installation.fingerprint;
          checkedExecutable = installation.sha256;
          checkedInstallation = installation;
          authentication.verified(installation.authenticationFingerprint);
          checkedAt = now();
          scope = installation.accountScope;

          return structuredClone(descriptor);
        }

        throw new ProviderUnavailableError(
          'PROBE_FAILED',
          'Claude installation changed repeatedly during its compatibility probe.',
        );
      } catch (error) {
        invalidate(error, inspectedAuthentication);

        return structuredClone(descriptor);
      }
    })();
    const running = discovery;
    try {
      return await running;
    } finally {
      discovered = true;
      if (discovery === running) {
        discovery = undefined;
      }
    }
  }

  async function readyInstallation(signal: AbortSignal) {
    for (let attempt = 0; attempt < 2; attempt++) {
      // A Turn never runs on a stale answer: the first attempt checks (a fresh probe is reused),
      // the second, after the installation changed, probes again.
      if (attempt === 0) {
        await discover(signal);
      } else {
        checkedAt = 0;
        await discover(signal);
      }

      if (descriptor.readiness !== 'ready') {
        throw new SessionError(
          descriptor.readiness === 'authenticationRequired'
            ? 'PROVIDER_AUTH_REQUIRED'
            : 'PROVIDER_UNAVAILABLE',
          descriptor.reason ?? 'Claude is unavailable.',
        );
      }

      const installation = await inspect(signal).catch((error: unknown) => {
        invalidate(error);

        throw error;
      });
      if (installation.fingerprint === checkedFingerprint && installation.accountScope === scope) {
        requireAuthentication(installation.authenticationFingerprint);

        return installation;
      }
    }

    invalidate();

    throw new SessionError(
      'PROVIDER_UNAVAILABLE',
      'Claude installation changed before invocation.',
    );
  }

  function validateModel(selection: Invocation['selection']) {
    const profile = claudeMode(selection);
    const models = modeModels.get(profile.modeId);
    if (!models) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'Requested native Claude mode is unavailable.',
      );
    }

    if (!selection.modelId && !selection.effort) {
      return;
    }

    const model = models.find((model) => model.modelId === (selection.modelId ?? 'default'));
    if (
      !model &&
      profile.modeId === 'auto' &&
      modeModels.get('plan')?.some((entry) => entry.modelId === (selection.modelId ?? 'default'))
    ) {
      throw new SessionError(
        'MODEL_UNSUPPORTED',
        'The installed Claude has no auto mode for this model; choose another model or mode.',
        { reason: 'mode-model-unsupported', field: 'providerModeId' },
      );
    }

    if (!model) {
      throw new SessionError('MODEL_UNSUPPORTED', 'Requested Claude model is unavailable.');
    }

    if (selection.effort && !model.efforts.includes(selection.effort)) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'Requested Claude effort is unavailable for this model.',
      );
    }
  }

  /** The account an account-limits read concerns: the probed installation's current login. */
  async function telemetryInstallation(signal: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      const installation = await inspect(signal);
      requireAuthentication(installation.authenticationFingerprint);
      if (descriptor.readiness === 'ready' && installation.fingerprint === checkedFingerprint) {
        return installation;
      }

      // Only the login was renewed since the last check (Claude Code rotates its access token):
      // check again, as a Turn start would, instead of failing every read until then. The check
      // runs to its own deadline; this read waits for it only within its own.
      if (
        attempt > 0 ||
        closing.signal.aborted ||
        descriptor.readiness !== 'ready' ||
        installation.sha256 !== checkedExecutable ||
        installation.accountScope !== scope
      ) {
        throw new SessionError(
          'PROVIDER_UNAVAILABLE',
          'Claude must be checked before a limits read.',
        );
      }

      signal.throwIfAborted();
      const checking = discover(AbortSignal.timeout(ProviderTimeouts.discoveryMs));
      await new Promise<void>((resolve, reject) => {
        const abort = () =>
          reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted.'));
        signal.addEventListener('abort', abort, { once: true });
        void checking.then(
          () => {
            signal.removeEventListener('abort', abort);
            resolve();
          },
          (error: unknown) => {
            signal.removeEventListener('abort', abort);
            reject(error instanceof Error ? error : new Error('Claude check failed.'));
          },
        );
      });
    }
  }

  /** One `get_usage` read with a checked installation; a CLI that refuses it is not asked again. */
  async function readLimitsWith(
    installation: Awaited<ReturnType<typeof inspect>>,
    signal: AbortSignal,
  ): Promise<MeasurementFact[]> {
    try {
      const windows = await (dependencies.readLimits ?? readClaudeLimits)({
        executable: installation.executable,
        secrets: installation.secrets,
        workspace: options.workspace,
        temporaryRoot: options.temporaryRoot,
        environment,
        signal,
        ...(options.logIgnored ? { onIgnored: options.logIgnored } : {}),
      });

      return [
        {
          kind: 'measurement',
          metric: 'limits',
          sampleId: 'claude-account-limits',
          // A window the answer omits (no value now) is unknown, not gone: the answer updates
          // only the windows it reports and is never a full snapshot of the account.
          windowUpdate: true,
          value: { windows },
        },
      ];
    } catch (error) {
      if (error instanceof ClaudeUsageUnsupported) {
        usageUnsupported = installation.sha256;

        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'The installed Claude does not support the read-only usage request.',
        );
      }

      throw error;
    }
  }

  return {
    telemetryGroups: ['usage', 'cost', 'limits'],
    telemetry: {
      /**
       * Account limits are readable while the probed installation answers the experimental usage
       * read; one that refused it is not asked again until the installation changes.
       */
      get refreshableGroups() {
        return usageUnsupported !== undefined && usageUnsupported === checkedExecutable
          ? []
          : (['limits'] as const);
      },
      async binding(signal) {
        const installation = await telemetryInstallation(
          AbortSignal.any([signal, AbortSignal.timeout(ProviderTimeouts.initializeMs)]),
        );

        return {
          accountScope: installation.accountScope,
          credentialGeneration: installation.authenticationFingerprint,
        };
      },
      async refresh(request, signal) {
        const bounded = AbortSignal.any([
          signal,
          closing.signal,
          AbortSignal.timeout(ProviderTimeouts.initializeMs),
        ]);
        if (request.groups.length !== 1 || request.groups[0] !== 'limits') {
          throw new SessionError(
            'CAPABILITY_UNSUPPORTED',
            'Only Claude account limits support a read-only refresh.',
          );
        }

        const installation = await telemetryInstallation(bounded);
        const matches = (current: typeof installation) =>
          current.accountScope === request.binding.accountScope &&
          current.authenticationFingerprint === request.binding.credentialGeneration;
        if (!matches(installation)) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Claude account binding changed.');
        }

        const measurements = await readLimitsWith(installation, bounded);
        const current = await inspect(bounded);
        bounded.throwIfAborted();
        if (!matches(current) || current.fingerprint !== installation.fingerprint) {
          throw new SessionError(
            'PROVIDER_UNAVAILABLE',
            'Claude changed during account telemetry refresh.',
          );
        }

        requireAuthentication(current.authenticationFingerprint);

        return measurements;
      },
      checkedBinding() {
        return descriptor.readiness === 'ready' && checkedInstallation
          ? {
              accountScope: checkedInstallation.accountScope,
              credentialGeneration: checkedInstallation.authenticationFingerprint,
            }
          : undefined;
      },
      async readLimits(binding, signal) {
        const installation = checkedInstallation;
        if (
          descriptor.readiness !== 'ready' ||
          installation?.accountScope !== binding.accountScope ||
          installation.authenticationFingerprint !== binding.credentialGeneration
        ) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Claude account binding changed.');
        }

        requireAuthentication(installation.authenticationFingerprint);

        return readLimitsWith(
          installation,
          AbortSignal.any([
            signal,
            closing.signal,
            AbortSignal.timeout(ProviderTimeouts.initializeMs),
          ]),
        );
      },
    },
    supportsManagedWrites: options.managedWrites === true,
    supportsPermissionAllowlist: true,
    supportsTurnInput: true,
    supportsSessionWorkspaces: true,
    describe: () => structuredClone(descriptor),
    refresh,
    contextScope: () => scope,
    limitHasRoom: claudeLimitHasRoom,
    async close() {
      closing.abort();
      // The probe disposes its process tree before its discovery settles (its cwd is the workspace).
      await discovery?.catch(() => undefined);
      await retrying;
    },
    async validate(selection, signal = AbortSignal.timeout(ProviderTimeouts.discoveryMs)) {
      if (selection.providerId !== 'claude') {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Claude provider identity is required.');
      }

      if (isWritingSessionMode(selection.mode) && !options.managedWrites) {
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'Claude writable dispatch requires Engine effect admission.',
        );
      }

      await readyInstallation(signal);
      await retriedMode(selection);
      validateModel(selection);
    },
    start(invocation, emit, signal) {
      const expectedContextKind = isWritingSessionMode(invocation.selection.mode)
        ? 'workspace-write'
        : 'read-only';
      if (
        (invocation.executionContext.kind !== 'read-only' &&
          invocation.executionContext.kind !== 'workspace-write') ||
        (expectedContextKind === 'workspace-write' &&
          (!options.managedWrites ||
            invocation.executionContext.kind !== 'workspace-write' ||
            invocation.executionContext.admission.operationId !== invocation.invocationId)) ||
        invocation.executionContext.kind !== expectedContextKind ||
        // The Runtime's checkout or a Specification's verified worktree (a write's folder is
        // checked against the Engine claim before any driver starts: managed-invocation).
        !isAbsolute(invocation.executionContext.workspace)
      ) {
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'Verified read-only workspace is required.',
        );
      }

      const workspace = invocation.executionContext.workspace;
      let verified = false;
      let expectedVersion: string | undefined;
      let launchFingerprint: string | undefined;
      let launchAuthentication: string | undefined;
      let dispatched = false;
      const beforeDispatch = invocation.beforeDispatch;

      return createClaudeOperation(
        {
          ...invocation,
          ...(beforeDispatch
            ? {
                beforeDispatch: async () => {
                  await beforeDispatch();
                  if (launchAuthentication) {
                    requireAuthentication(launchAuthentication);
                  }

                  dispatched = true;
                },
              }
            : {}),
        },
        async (fact) => {
          if (
            fact.kind === 'outcome' &&
            fact.error &&
            ['PROVIDER_UNAVAILABLE', 'PROVIDER_AUTH_REQUIRED'].includes(fact.error.code)
          ) {
            invalidate(
              fact.error.code === 'PROVIDER_AUTH_REQUIRED'
                ? new SessionError('PROVIDER_AUTH_REQUIRED', fact.error.message)
                : undefined,
              dispatched ? launchAuthentication : undefined,
              dispatched ? 'operation' : 'discovery',
            );
          } else if (
            // A frame this adapter refused says nothing about Claude's availability, nor does one
            // launch that ran out of time (a slow start fails that Turn; the next one starts anew).
            (fact.kind === 'lost' && !fact.message.startsWith(claudeLoss.rejected)) ||
            (fact.kind === 'outcome' && fact.error?.code === 'PROCESS_FAILED')
          ) {
            // One Turn's lost or failed process is no evidence about Claude itself: the last answer
            // stays readable and the next Turn start or catalogue read probes again.
            checkedAt = 0;
          }

          await emit(fact);
        },
        signal,
        {
          async launch(operationSignal) {
            const installation = await readyInstallation(operationSignal);
            launchFingerprint = installation.fingerprint;
            launchAuthentication = installation.authenticationFingerprint;
            await retriedMode(invocation.selection);
            validateModel(invocation.selection);
            if (installation.accountScope !== invocation.providerContext?.scope) {
              throw new SessionError(
                'SESSION_RECOVERY_REQUIRED',
                'Claude account changed after native context admission.',
              );
            }

            const temporary = await createInvocationScope(
              options.temporaryRoot,
              invocation.invocationId,
            );

            return launchOwnedProcess({
              invocationId: invocation.invocationId,
              scope: temporary,
              executable: installation.executable,
              cwd: workspace,
              args: claudeArguments(
                invocation.selection,
                invocation.providerContext,
                invocation.permissions,
                offeredArtifactTools(invocation.artifacts),
                invocation.webAllowed !== false,
              ),
              environment: withRuntimeEntries(environment, invocation.runtimeEnvironment?.values),
              signal: operationSignal,
              shortenLine: shortenClaudeToolResult,
              secrets: [...installation.secrets, ...(invocation.runtimeEnvironment?.secrets ?? [])],
              ...(invocation.recordProcess ? { record: invocation.recordProcess } : {}),
            });
          },
          async initialize(payload) {
            const actual = claudeModels(payload, claudeMode(invocation.selection).modeId);
            const model =
              invocation.selection.modelId ?? (invocation.selection.effort ? 'default' : undefined);
            if (
              model &&
              !actual.some(
                (entry) =>
                  entry.modelId === model &&
                  (!invocation.selection.effort ||
                    entry.efforts.includes(invocation.selection.effort)),
              )
            ) {
              throw new SessionError(
                'MODEL_UNSUPPORTED',
                'Claude model capabilities changed before dispatch.',
              );
            }

            const current = await inspect(signal);
            if (
              current.fingerprint !== launchFingerprint ||
              current.accountScope !== invocation.providerContext?.scope
            ) {
              throw new SessionError(
                'SESSION_RECOVERY_REQUIRED',
                'Claude installation changed before dispatch.',
              );
            }

            requireAuthentication(current.authenticationFingerprint);
            expectedVersion = claudeVersion(payload);
          },
          ...(options.logRejection ? { onRejected: options.logRejection } : {}),
          ...(options.logIgnored ? { onIgnored: options.logIgnored } : {}),
          ...(options.compatibility?.ignoreUnknownFrames?.length
            ? { ignoredUnknownFrames: new Set(options.compatibility.ignoreUnknownFrames) }
            : {}),
          cliVersion: () => expectedVersion,
          productCli: productCliGuard({
            pathValue: Object.entries(environment.values).find(
              ([name]) => name.toUpperCase() === 'PATH',
            )?.[1],
            platform: process.platform,
            workspace,
          }),
          verifyFrame(frame) {
            const status = frame.type === 'system' && frame.subtype === 'status';
            if (!verified) {
              try {
                if (status) {
                  // Claude may report its permission mode before system/init.
                  verifyClaudeStatus(frame, invocation.selection, expectedVersion);

                  return;
                }

                const plugins = verifyClaudeInit(
                  frame,
                  workspace,
                  expectedVersion,
                  invocation.selection,
                  offeredArtifactTools(invocation.artifacts),
                  invocation.webAllowed !== false,
                );
                if (plugins.length > 0) {
                  options.logBuiltinPlugins?.(plugins, claudeVersion(frame));
                }
              } catch (error) {
                invalidate(
                  new ProviderUnavailableError(
                    'RESTRICTION_UNSUPPORTED',
                    error instanceof ClaudeRestrictionError
                      ? error.message
                      : 'Claude invocation does not satisfy the restricted protocol profile.',
                  ),
                );

                throw error;
              }

              verified = true;
            } else if (status) {
              verifyClaudeStatus(frame, invocation.selection, expectedVersion);
            } else if (frame.type === 'system' && frame.subtype === 'init') {
              verifyClaudeInit(
                frame,
                workspace,
                expectedVersion,
                invocation.selection,
                offeredArtifactTools(invocation.artifacts),
                invocation.webAllowed !== false,
              );
            }
          },
        },
      );
    },
  };
}
