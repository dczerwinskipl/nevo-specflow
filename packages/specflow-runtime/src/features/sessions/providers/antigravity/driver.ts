import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { SessionError } from '../../errors';
import { ProviderTitles } from '../titles';
import { ProviderTimeouts, type Invocation, type SessionDriver } from '../driver';
import type { MeasurementFact } from '../../persistence/protocol';
import { createInvocationScope, launchOwnedProcess } from '../process';
import { createProviderAuthentication } from '../authentication';
import { classifyProviderInstallation, executableCompatibility } from '../compatibility/catalogue';
import {
  createExecutableLocator,
  executableFields,
  withExecutableFields,
  type ExecutableResolution,
} from '../executable';
import { projectProviderEnvironment, withRuntimeEntries } from '../process';
import { productCliGuard, withAbsolutePath, type ProductCliTrust } from '../claude/cli-path';
import { installationUnavailable, ProviderUnavailableError } from '../unavailable';
import { antigravityExecutable } from './executable';
import { admitProvider } from '../compatibility/admission';
import { antigravityArguments, antigravityMode, antigravityModes } from './discovery';
import {
  inspectAntigravityInstallation,
  prepareAntigravityProfile,
  type AntigravityInstallation,
} from './installation';
import { probeAntigravity } from './probe';
import { createAntigravityOperation } from './operation';
import { createAntigravityQuestionBridge } from './question-bridge';
import { antigravityHooks } from './hook-launcher';
import { AntigravityProtocolError, type AntigravityInit } from './protocol';
import type { ProviderCompatibilityOverrides } from '../../configuration';
import {
  AntigravityUsageUnsupported,
  antigravityUsageSupported,
  readAntigravityLimits,
} from './telemetry';

const cacheMs = 30000;
// Keep all 256 identity bits while avoiding the native Windows HOME length limit.
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');

export function createAntigravityDriver(
  options: {
    workspace: string;
    temporaryRoot: string;
    homeRoot: string;
    executable?: string;
    compatibility?: ProviderCompatibilityOverrides;
    managedWrites?: boolean;
    defaultModeId?: string;
    /** The Runtime log: why SpecFlow denied a native hook or could not settle an invocation. */
    logRejection?: (reason: string) => void;
  },
  dependencies: {
    inspect?: (signal: AbortSignal, workspace?: string) => Promise<AntigravityInstallation>;
    probe?: typeof probeAntigravity;
    launch?: typeof launchOwnedProcess;
    helper?: string;
    readLimits?: typeof readAntigravityLimits;
  } = {},
): SessionDriver {
  const locator = createExecutableLocator(antigravityExecutable, {
    ...(options.executable !== undefined ? { configured: options.executable } : {}),
    // The version check runs with the user's own profile, so it must not start an update.
    environment: projectProviderEnvironment({
      host: process.env,
      configured: { NO_COLOR: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
    }),
    workspace: options.workspace,
    ...executableCompatibility('antigravity'),
  });
  /** The executable the last inspection ran; kept on the descriptor when a later check fails. */
  let resolution: ExecutableResolution | undefined;
  const inspect =
    dependencies.inspect ??
    (async (signal: AbortSignal, workspace: string = options.workspace) => {
      resolution = undefined;
      const found = await locator.resolve(signal);
      resolution = found;

      return inspectAntigravityInstallation({
        ...options,
        workspace,
        executable: found.path,
        version: found.version,
        signal,
      }).catch(installationUnavailable);
    });
  const probe = dependencies.probe ?? probeAntigravity;
  const launch = dependencies.launch ?? launchOwnedProcess;
  const authentication = createProviderAuthentication();
  let descriptor: ProviderDescriptor = {
    providerId: 'antigravity',
    title: ProviderTitles.antigravity,
    readiness: 'unknown',
    models: [],
    modes: ['workspace-write', 'unrestricted'],
    capabilities: {
      questions: true,
      permissions: true,
      cancel: true,
      resume: true,
      modelOverride: true,
      effortOverride: false,
    },
  };
  let scope = '';
  let checkedFingerprint = '';
  let checkedAt = 0;
  let discovery: Promise<ProviderDescriptor> | undefined;
  /** The installation of the last successful check. */
  let checkedInstallation: AntigravityInstallation | undefined;
  /**
   * The version of the last checked executable; kept when a later check fails, so the limits group
   * follows only what the installation is known to be.
   */
  let checkedVersion: string | undefined;
  /** The executable (sha256) that answered the usage command outside this adapter's contract. */
  let usageUnsupported: string | undefined;

  function invalidate(error?: unknown, fingerprint?: string) {
    const authRequired = error instanceof SessionError && error.code === 'PROVIDER_AUTH_REQUIRED';
    if (authRequired && fingerprint && !authentication.reject(fingerprint)) {
      return;
    }

    checkedAt = 0;
    scope = '';
    checkedInstallation = undefined;
    descriptor = {
      ...withExecutableFields(
        descriptor,
        executableFields(antigravityExecutable, resolution, error),
      ),
      models: [],
      readiness: authRequired ? 'authenticationRequired' : 'unavailable',
      reasonCode: authRequired
        ? 'AUTHENTICATION_REQUIRED'
        : error instanceof ProviderUnavailableError
          ? error.reasonCode
          : error instanceof AntigravityProtocolError
            ? 'PROTOCOL_UNSUPPORTED'
            : 'PROBE_FAILED',
      reason: authRequired
        ? 'Sign in using the Antigravity CLI, then recheck availability.'
        : error instanceof ProviderUnavailableError
          ? error.message
          : error instanceof AntigravityProtocolError
            ? 'Antigravity answered outside the implemented protocol.'
            : 'Antigravity availability must be rechecked.',
    };
    delete descriptor.compatibility;
  }

  function requireAuthentication(fingerprint: string) {
    if (authentication.isRejected(fingerprint)) {
      throw new SessionError(
        'PROVIDER_AUTH_REQUIRED',
        'Sign in using the Antigravity CLI, then recheck availability.',
      );
    }
  }

  function validateInit(
    init: AntigravityInit,
    workspace: string = options.workspace,
    questions = false,
    expectedPermissionMode: 'proceed-in-sandbox' | 'always-proceed' = 'proceed-in-sandbox',
  ) {
    const normalize = (path: string) => resolve(path).toLowerCase();
    // Require the APIs used by this adapter, rather than a tested binary/hash.
    // Additional tools do not disable a compatible update: the hook still
    // denies operations without explicitly supported handlers and schemas.
    const requiredTools = ['view_file', 'write_to_file', 'run_command'];
    if (questions) {
      requiredTools.push('call_mcp_tool');
    }

    if (
      normalize(init.cwd) !== normalize(workspace) ||
      init.permissionMode !== expectedPermissionMode ||
      !requiredTools.every((tool) => init.tools.includes(tool))
    ) {
      throw new AntigravityProtocolError();
    }
  }

  async function refresh(
    signal: AbortSignal,
    refreshOptions: { recheck?: boolean } = {},
  ): Promise<ProviderDescriptor> {
    if (refreshOptions.recheck && !discovery) {
      locator.forget();
      checkedAt = 0;
    }

    discovery ??= (async () => {
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(ProviderTimeouts.discoveryMs)]);
      let authenticationFingerprint: string | undefined;
      try {
        const installation = await inspect(bounded);
        authenticationFingerprint = installation.authenticationFingerprint;
        requireAuthentication(authenticationFingerprint);
        if (installation.fingerprint === checkedFingerprint && Date.now() - checkedAt < cacheMs) {
          authentication.verified(authenticationFingerprint);
          checkedInstallation = installation;

          return structuredClone(descriptor);
        }

        const compatibility = classifyProviderInstallation({
          ...installation,
          providerId: 'antigravity',
        });
        if (compatibility.classification === 'unsupported') {
          throw new ProviderUnavailableError('KNOWN_INCOMPATIBILITY', compatibility.reason);
        }

        // Discovery never rewrites another invocation's MCP or hook configuration.
        const temporary = await createInvocationScope(options.homeRoot, randomUUID());
        const profile = await prepareAntigravityProfile(installation, {
          home: temporary.directory,
        });
        let verified = false;
        let result: Awaited<ReturnType<typeof probeAntigravity>>;
        try {
          result = await probe({
            ...installation,
            temporaryRoot: options.temporaryRoot,
            environment: profile.environment,
            signal: bounded,
            selection: { providerId: 'antigravity', mode: 'workspace-write' },
          });
          verified = true;
        } finally {
          // If native ownership is uncertain, retain the private profile for diagnosis.
          await temporary.close(verified);
        }

        validateInit(result.initialization);
        const current = await inspect(bounded);
        if (
          current.fingerprint !== installation.fingerprint ||
          current.accountScope !== installation.accountScope
        ) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity changed during discovery.');
        }

        requireAuthentication(current.authenticationFingerprint);
        const admission = admitProvider(compatibility, {
          configured: true,
          authenticated: true,
          protocolVerified: true,
          executionPolicyChecked: true,
          executionMode: 'workspace-write',
          managedEffectsAvailable: options.managedWrites,
        });
        descriptor = {
          ...withExecutableFields(descriptor, executableFields(antigravityExecutable, resolution)),
          models: result.models,
          readiness: admission.allowed ? 'ready' : 'unavailable',
          defaultModeId: options.defaultModeId ?? 'accept-edits',
          providerModes: antigravityModes.map((mode) => ({
            ...mode,
            readiness: admission.allowed ? 'ready' : 'unavailable',
            compatibility: compatibility.classification,
          })),
          compatibility: {
            classification: compatibility.classification,
            protocolProfile: 'antigravity-stream-json-v1',
            ...(options.compatibility ? { overrides: options.compatibility } : {}),
          },
          ...(!admission.allowed
            ? { reason: 'Managed Antigravity requires Engine write admission.' }
            : {}),
        };
        if (admission.allowed) {
          delete descriptor.reason;
          delete descriptor.reasonCode;
        }

        authentication.verified(current.authenticationFingerprint);
        checkedFingerprint = current.fingerprint;
        checkedAt = Date.now();
        scope = current.accountScope;
        checkedInstallation = current;
        checkedVersion = current.version;
      } catch (error) {
        invalidate(error, authenticationFingerprint);
      }

      return structuredClone(descriptor);
    })();
    try {
      return await discovery;
    } finally {
      discovery = undefined;
    }
  }

  async function ready(signal: AbortSignal) {
    await refresh(signal);
    if (descriptor.readiness !== 'ready') {
      throw new SessionError(
        descriptor.readiness === 'authenticationRequired'
          ? 'PROVIDER_AUTH_REQUIRED'
          : 'PROVIDER_UNAVAILABLE',
        descriptor.reason ?? 'Antigravity is unavailable.',
      );
    }

    const installation = await inspect(signal);
    requireAuthentication(installation.authenticationFingerprint);
    if (installation.fingerprint !== checkedFingerprint || installation.accountScope !== scope) {
      invalidate();

      throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity changed before invocation.');
    }

    authentication.verified(installation.authenticationFingerprint);

    return installation;
  }

  function validateSelection(selection: Invocation['selection']) {
    antigravityMode(selection);
    if (selection.providerId !== 'antigravity') {
      throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity provider identity is required.');
    }

    if (
      selection.modelId &&
      !descriptor.models.some((model) => model.modelId === selection.modelId)
    ) {
      throw new SessionError('MODEL_UNSUPPORTED', 'Select an available Antigravity model.');
    }

    if (selection.effort) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'Antigravity effort discovery is unavailable.',
      );
    }
  }

  /**
   * Whether the checked installation reads its plan limits: a CLI of at least 1.5.22 (an older or
   * unknown one is never asked) that has not answered the usage command outside this adapter's
   * contract.
   */
  function usageSupported() {
    return (
      descriptor.readiness === 'ready' &&
      checkedInstallation !== undefined &&
      antigravityUsageSupported(checkedVersion) &&
      usageUnsupported !== checkedInstallation.sha256
    );
  }

  /**
   * The installation an account-limits read concerns: the checked one, inspected again (the one
   * binding verification of a read). A renewed access token of the same account and installation
   * renews the checked binding, as the cached check of a Turn start accepts it; any other change
   * fails until a full check.
   */
  async function telemetryInstallation(signal: AbortSignal) {
    const installation = await inspect(signal);
    requireAuthentication(installation.authenticationFingerprint);
    if (
      descriptor.readiness !== 'ready' ||
      !checkedInstallation ||
      installation.fingerprint !== checkedFingerprint ||
      installation.accountScope !== scope
    ) {
      throw new SessionError(
        'PROVIDER_UNAVAILABLE',
        'Antigravity must be checked before a limits read.',
      );
    }

    authentication.verified(installation.authenticationFingerprint);
    checkedInstallation = installation;

    return installation;
  }

  /** One `agy usage --json` read; a CLI that answers outside the contract is not asked again. */
  async function readLimitsWith(
    installation: AntigravityInstallation,
    signal: AbortSignal,
  ): Promise<MeasurementFact[]> {
    if (!usageSupported()) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'The installed Antigravity does not support the read-only usage command.',
      );
    }

    try {
      const windows = await (dependencies.readLimits ?? readAntigravityLimits)(
        { installation, temporaryRoot: options.temporaryRoot, signal },
        launch,
      );

      return [
        {
          kind: 'measurement',
          metric: 'limits',
          sampleId: 'antigravity-account-limits',
          // A bucket the answer omits (or cannot be read) is unknown, not gone: the answer
          // updates only the windows it reports and is never a full snapshot of the account.
          windowUpdate: true,
          // SpecFlow runs `agy` with its credits switched off, so bought ones are never used.
          value: { windows, extraUsage: 'off' },
        },
      ];
    } catch (error) {
      if (error instanceof AntigravityUsageUnsupported) {
        usageUnsupported = installation.sha256;

        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'The installed Antigravity does not support the read-only usage command.',
        );
      }

      throw error;
    }
  }

  const bindingOf = (installation: AntigravityInstallation) => ({
    accountScope: installation.accountScope,
    credentialGeneration: installation.authenticationFingerprint,
  });

  return {
    /**
     * Limits are a group of every Antigravity whose last checked executable is not known to lack
     * the usage command (independent of readiness and of an answer outside the contract, which
     * only stop the read): stored readings stay visible, as for Claude and Codex.
     */
    get telemetryGroups() {
      return checkedVersion !== undefined && !antigravityUsageSupported(checkedVersion)
        ? (['usage'] as const)
        : (['usage', 'limits'] as const);
    },
    telemetry: {
      get refreshableGroups() {
        return usageSupported() ? (['limits'] as const) : [];
      },
      async binding(signal) {
        return bindingOf(
          await telemetryInstallation(
            AbortSignal.any([signal, AbortSignal.timeout(ProviderTimeouts.initializeMs)]),
          ),
        );
      },
      async refresh(request, signal) {
        const bounded = AbortSignal.any([
          signal,
          AbortSignal.timeout(ProviderTimeouts.initializeMs),
        ]);
        if (request.groups.length !== 1 || request.groups[0] !== 'limits') {
          throw new SessionError(
            'CAPABILITY_UNSUPPORTED',
            'Only Antigravity account limits support a read-only refresh.',
          );
        }

        const installation = await telemetryInstallation(bounded);
        const matches = (current: AntigravityInstallation) =>
          current.accountScope === request.binding.accountScope &&
          current.authenticationFingerprint === request.binding.credentialGeneration;
        if (!matches(installation)) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity account binding changed.');
        }

        const measurements = await readLimitsWith(installation, bounded);
        const current = await inspect(bounded);
        bounded.throwIfAborted();
        if (!matches(current) || current.fingerprint !== installation.fingerprint) {
          throw new SessionError(
            'PROVIDER_UNAVAILABLE',
            'Antigravity changed during account telemetry refresh.',
          );
        }

        requireAuthentication(current.authenticationFingerprint);

        return measurements;
      },
      checkedBinding() {
        return descriptor.readiness === 'ready' && checkedInstallation
          ? bindingOf(checkedInstallation)
          : undefined;
      },
      async readLimits(binding, signal) {
        const installation = checkedInstallation;
        if (
          descriptor.readiness !== 'ready' ||
          installation?.accountScope !== binding.accountScope ||
          installation.authenticationFingerprint !== binding.credentialGeneration
        ) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity account binding changed.');
        }

        requireAuthentication(installation.authenticationFingerprint);

        return readLimitsWith(
          installation,
          AbortSignal.any([signal, AbortSignal.timeout(ProviderTimeouts.initializeMs)]),
        );
      },
    },
    nativeContextMode: 'provider-assigned',
    supportsManagedWrites: options.managedWrites === true,
    supportsSessionWorkspaces: true,
    supportsPermissionAllowlist: true,
    plansOnly: (selection) => antigravityMode(selection).modeId === 'plan',
    describe: () => structuredClone(descriptor),
    contextScope: () => scope,
    refresh,
    async validate(selection, signal = AbortSignal.timeout(ProviderTimeouts.discoveryMs)) {
      await ready(signal);
      validateSelection(selection);
    },
    start(invocation, emit, signal) {
      if (!invocation.beforeDispatch) {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'Durable dispatch admission is required.',
        );
      }

      const execution = invocation.executionContext;
      if (
        execution.kind !== 'workspace-write' ||
        !isAbsolute(execution.workspace) ||
        resolve(execution.admission.workspace) !== resolve(execution.workspace) ||
        !options.managedWrites ||
        execution.admission.operationId !== invocation.invocationId
      ) {
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'Matching managed workspace execution authority is required.',
        );
      }

      const workspace = execution.workspace;
      let installation: AntigravityInstallation | undefined;
      let nativeSessionId: string | undefined;
      let nativeTools: readonly string[] = [];
      let dispatchAuthentication: string | undefined;
      async function revalidate(operationSignal: AbortSignal) {
        const current = await inspect(operationSignal, workspace);
        if (
          current.fingerprint !== installation?.fingerprint ||
          current.accountScope !== invocation.providerContext?.scope
        ) {
          throw new SessionError(
            'SESSION_RECOVERY_REQUIRED',
            'Antigravity account or installation changed before dispatch.',
          );
        }

        requireAuthentication(current.authenticationFingerprint);
        dispatchAuthentication = current.authenticationFingerprint;
        authentication.verified(dispatchAuthentication);
      }

      return createAntigravityOperation(
        invocation,
        async (fact) => {
          if (fact.kind === 'outcome' && fact.error?.code === 'PROVIDER_AUTH_REQUIRED') {
            invalidate(
              new SessionError('PROVIDER_AUTH_REQUIRED', 'Native authentication is required.'),
              dispatchAuthentication ?? installation?.authenticationFingerprint,
            );
          } else if (fact.kind === 'lost') {
            // One Turn's lost process is no evidence about Antigravity itself: the last answer
            // stays readable and the next Turn start or catalogue read probes again.
            checkedAt = 0;
          }

          await emit(fact);
        },
        signal,
        {
          ...(options.logRejection ? { onRejected: options.logRejection } : {}),
          ...(options.compatibility?.ignoreUnknownFrames?.length
            ? { ignoredUnknownFrames: new Set(options.compatibility.ignoreUnknownFrames) }
            : {}),
          cliVersion: () => installation?.version,
          async beforeDispatch(operationSignal) {
            await invocation.beforeDispatch?.();
            operationSignal.throwIfAborted();
            await revalidate(operationSignal);
          },
          async beforeInput(init, operationSignal) {
            validateInit(
              init,
              workspace,
              true,
              invocation.selection.mode === 'unrestricted'
                ? 'always-proceed'
                : 'proceed-in-sandbox',
            );
            await revalidate(operationSignal);
            nativeSessionId = init.conversationId;
            nativeTools = Object.freeze([...init.tools]);
          },
          async launch(operationSignal) {
            const base = await ready(operationSignal);
            validateSelection(invocation.selection);
            if (resolve(workspace) === resolve(options.workspace)) {
              installation = base;
            } else {
              const target = await inspect(operationSignal, workspace);
              requireAuthentication(target.authenticationFingerprint);
              if (
                resolve(target.workspace) !== resolve(workspace) ||
                target.sha256 !== base.sha256 ||
                target.accountScope !== scope
              ) {
                throw new SessionError(
                  'PROVIDER_UNAVAILABLE',
                  'Antigravity changed before invocation.',
                );
              }

              authentication.verified(target.authenticationFingerprint);
              installation = target;
            }

            if (installation.accountScope !== invocation.providerContext?.scope) {
              throw new SessionError(
                'SESSION_RECOVERY_REQUIRED',
                'Antigravity account changed after context admission.',
              );
            }

            const temporary = await createInvocationScope(
              // Hook credentials must not become files the provider can discover
              // through ordinary in-workspace file tools.
              options.homeRoot,
              invocation.invocationId,
            );
            let launched = false;
            let bridge: Awaited<ReturnType<typeof createAntigravityQuestionBridge>> | undefined;
            let checkProductCli: (() => Promise<ProductCliTrust>) | undefined;
            try {
              const helper =
                dependencies.helper ??
                fileURLToPath(
                  import.meta.url.endsWith('.ts')
                    ? import.meta.resolve('@nevo/specflow-runtime/antigravity-hook')
                    : new URL('./antigravity-hook.js', import.meta.url),
                );
              const home = join(
                options.homeRoot,
                'account-' + digest(installation.accountScope),
                'session-' + digest(invocation.sessionId),
              );
              bridge = await createAntigravityQuestionBridge({
                invocation: {
                  sessionId: invocation.sessionId,
                  turnId: invocation.turnId,
                  invocationId: invocation.invocationId,
                  ...(invocation.artifacts ? { artifacts: invocation.artifacts } : {}),
                },
                emit,
                signal: operationSignal,
                ...(options.logRejection ? { onRejected: options.logRejection } : {}),
                ...(invocation.permissions
                  ? {
                      allowlist: invocation.permissions.allow,
                      // Antigravity's native run_command executes in PowerShell on Windows and
                      // POSIX sh on Linux/macOS.
                      commandShell: process.platform === 'win32' ? 'powershell' : 'posix',
                      productCli: () =>
                        checkProductCli
                          ? checkProductCli()
                          : Promise.resolve({
                              trusted: false,
                              reason:
                                'SpecFlow has no product CLI trust information for this Turn.',
                            }),
                    }
                  : {}),
                discovery: {
                  workspace,
                  temporaryRoot: options.homeRoot,
                  helper,
                  launch,
                },
                permissionContext: () =>
                  nativeSessionId
                    ? {
                        nativeSessionId,
                        nativeTools,
                        workspace,
                        writable: true,
                        ...(invocation.selection.mode === 'unrestricted'
                          ? { unrestricted: true }
                          : {}),
                        planning: antigravityMode(invocation.selection).modeId === 'plan',
                        // Every command requires an explicit, one-shot host grant unless allowed
                        // by the invocation's verified product CLI allowlist (D20) or running in
                        // the explicit unrestricted profile.
                        // File tools use Runtime-held path identities instead.
                        commandsAllowed: true,
                        discoveryEnabled: true,
                        artifactsEnabled: invocation.artifacts !== undefined,
                        webAllowed: invocation.webAllowed !== false,
                        toolDescriptions: join(home, '.gemini', 'antigravity-cli', 'mcp'),
                        conversations: join(home, '.gemini', 'antigravity-cli', 'brain'),
                      }
                    : undefined,
              });
              const configurationPath = await temporary.temporaryFile(
                'hook-client.json',
                JSON.stringify(bridge.nativeHookClientConfiguration),
              );
              const hooks = antigravityHooks({
                systemRoot: installation.host.SYSTEMROOT ?? installation.host.SystemRoot ?? '',
                node: process.execPath,
                helper,
              });
              const profile = await prepareAntigravityProfile(installation, {
                home,
                mcp: bridge.configuration,
                permissionRule: bridge.permissionRule,
                discoveryPermissionRules: bridge.discoveryPermissionRules,
                artifactPermissionRules: bridge.artifactPermissionRules,
                hooks,
                unrestricted: invocation.selection.mode === 'unrestricted',
              });
              const mergedEnvironment = withRuntimeEntries(
                {
                  values: {
                    ...profile.environment.values,
                    NEVO_ANTIGRAVITY_HOOK_CONFIG: configurationPath,
                  },
                  sources: {
                    ...profile.environment.sources,
                    NEVO_ANTIGRAVITY_HOOK_CONFIG: 'runtime' as const,
                  },
                },
                invocation.runtimeEnvironment?.values,
              );
              const environment = {
                ...mergedEnvironment,
                values: withAbsolutePath(mergedEnvironment.values, process.platform),
              };
              checkProductCli = productCliGuard({
                pathValue: Object.entries(environment.values).find(
                  ([name]) => name.toUpperCase() === 'PATH',
                )?.[1],
                platform: process.platform,
                workspace,
                shell: process.platform === 'win32' ? 'powershell' : 'posix',
              });
              const owner = await launch({
                invocationId: invocation.invocationId,
                scope: temporary,
                executable: installation.executable,
                args: antigravityArguments(invocation.selection, invocation.providerContext),
                cwd: workspace,
                environment,
                signal: operationSignal,
                maxFrameBytes: 1024 * 1024,
                secrets: [
                  bridge.nativeHookClientConfiguration.token,
                  ...(invocation.runtimeEnvironment?.secrets ?? []),
                ],
                ...(invocation.recordProcess ? { record: invocation.recordProcess } : {}),
              });
              launched = true;

              return { owner, interactions: bridge };
            } finally {
              if (!launched) {
                await bridge?.close().catch(() => undefined);
                await temporary.close();
              }
            }
          },
        },
      );
    },
  };
}
