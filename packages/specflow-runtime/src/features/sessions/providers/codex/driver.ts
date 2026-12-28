import { isAbsolute, resolve } from 'node:path';
import { isWritingSessionMode, type ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { SessionError } from '../../errors';
import { ProviderTitles } from '../titles';
import { ProviderTimeouts, type SessionDriver, type Invocation } from '../driver';
import { createDiagnosticStore, createInvocationScope, launchOwnedProcess } from '../process';
import {
  classifyProviderInstallation,
  compatibilityForExecution,
  executableCompatibility,
} from '../compatibility/catalogue';
import {
  createExecutableLocator,
  executableFields,
  withExecutableFields,
  type ExecutableResolution,
} from '../executable';
import { projectProviderEnvironment, withRuntimeEntries } from '../process';
import {
  productCliGuard,
  productCliTrust,
  withAbsolutePath,
  type ProductCliTrust,
} from '../claude/cli-path';
import { installationUnavailable, ProviderUnavailableError } from '../unavailable';
import { hasPowershell } from './command-shell';
import { codexExecutable } from './executable';
import { admitProvider } from '../compatibility/admission';
import { inspectCodexInstallation, codexArguments } from './installation';
import { probeCodex } from './probe';
import { codexMode, codexModes } from './modes';
import { CodexRpcError } from './rpc';
import { createCodexOperation } from './operation';
import { createProviderAuthentication } from '../authentication';
import type { ProviderCompatibilityOverrides } from '../../configuration';
import { readCodexLimits } from './telemetry';

const pathOf = (values: Readonly<Record<string, string>>): string | undefined =>
  Object.entries(values).find(([name]) => name.toUpperCase() === 'PATH')?.[1];

/** Characters of Codex's error output logged with a stop. */
const loggedErrorOutput = 8192;

export function createCodexDriver(
  options: {
    workspace: string;
    temporaryRoot: string;
    homeRoot: string;
    executable?: string;
    compatibility?: ProviderCompatibilityOverrides;
    managedWrites?: boolean;
    defaultModeId?: string;
    /**
     * The Runtime log: why a dispatched Turn ended without an outcome from Codex; with
     * `logErrorOutput` also the end of what the process wrote to its error output, if anything.
     */
    logStop?: (reason: string, stderr?: string) => void;
    /**
     * Capture Codex's error output for `logStop`. Off by default: only known secrets are removed from
     * it, so it may hold paths, tool errors or parts of API answers.
     */
    logErrorOutput?: boolean;
    /** The Runtime log: a notification or item type SpecFlow does not know was ignored. */
    logIgnored?: (name: string) => void;
  },
  dependencies: {
    inspect?: (
      signal: AbortSignal,
      workspace?: string,
    ) => ReturnType<typeof inspectCodexInstallation>;
    probe?: typeof probeCodex;
    launch?: typeof launchOwnedProcess;
    readLimits?: typeof readCodexLimits;
  } = {},
): SessionDriver {
  const locator = createExecutableLocator(codexExecutable, {
    ...(options.executable !== undefined ? { configured: options.executable } : {}),
    environment: projectProviderEnvironment({ host: process.env, inherit: ['PROGRAMDATA'] }),
    workspace: options.workspace,
    ...executableCompatibility('codex'),
  });
  /** The executable the last inspection ran; kept on the descriptor when a later check fails. */
  let resolution: ExecutableResolution | undefined;
  const inspect =
    dependencies.inspect ??
    (async (signal: AbortSignal, workspace: string = options.workspace) => {
      resolution = undefined;
      const found = await locator.resolve(signal);
      resolution = found;

      return inspectCodexInstallation({
        ...options,
        workspace,
        executable: found.path,
        signal,
      }).catch(installationUnavailable);
    });
  const probe = dependencies.probe ?? probeCodex;
  const launch = dependencies.launch ?? launchOwnedProcess;
  let descriptor: ProviderDescriptor = {
    providerId: 'codex',
    title: ProviderTitles.codex,
    readiness: 'unknown',
    models: [],
    modes: ['read-only'],
    capabilities: {
      questions: true,
      permissions: options.managedWrites === true,
      cancel: true,
      resume: true,
      modelOverride: true,
      effortOverride: true,
    },
  };
  let checkedAt = 0,
    checkedFingerprint = '',
    scope = '';
  let discovery: Promise<ProviderDescriptor> | undefined;
  /** The installation of the last successful check: what an automatic limits read runs. */
  let checkedInstallation: Awaited<ReturnType<typeof inspect>> | undefined;
  const authentication = createProviderAuthentication();
  const diagnostics = createDiagnosticStore({
    enabled: options.logErrorOutput === true,
    maxInvocationBytes: 64 * 1024,
    maxTotalBytes: 2 * 1024 * 1024,
    maxAgeMs: 60 * 60 * 1000,
  });
  function invalidate(
    error?: unknown,
    authenticationFingerprint?: string,
    source: 'discovery' | 'operation' = 'discovery',
  ) {
    const authRequired = error instanceof SessionError && error.code === 'PROVIDER_AUTH_REQUIRED';
    if (authRequired && authenticationFingerprint) {
      const current = authentication.reject(authenticationFingerprint);
      if (source === 'operation' && !current) {
        return;
      }
    }

    checkedAt = 0;
    scope = '';
    const incompatible = error instanceof CodexRpcError && error.kind === 'protocol';
    descriptor = {
      ...withExecutableFields(descriptor, executableFields(codexExecutable, resolution, error)),
      models: [],
      readiness: authRequired ? 'authenticationRequired' : 'unavailable',
      reasonCode: authRequired
        ? 'AUTHENTICATION_REQUIRED'
        : error instanceof ProviderUnavailableError
          ? error.reasonCode
          : incompatible
            ? 'PROTOCOL_UNSUPPORTED'
            : 'PROBE_FAILED',
      reason:
        error instanceof SessionError
          ? error.message
          : incompatible
            ? 'Codex app-server answered outside the implemented protocol.'
            : 'Codex availability must be rechecked.',
    };
    delete descriptor.compatibility;
    if (incompatible) {
      descriptor.compatibility = {
        classification: 'unsupported',
        protocolProfile: 'codex-app-server-v2',
      };
    }
  }

  function requireAuthentication(fingerprint: string) {
    if (!authentication.isRejected(fingerprint)) {
      return;
    }

    const error = new SessionError(
      'PROVIDER_AUTH_REQUIRED',
      'Sign in again using the Codex CLI, then recheck provider availability.',
    );
    invalidate(error, fingerprint);

    throw error;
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
      let inspectedAuthentication: string | undefined;
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          inspectedAuthentication = undefined;
          const installation = await inspect(bounded);
          inspectedAuthentication = installation.authenticationFingerprint;
          requireAuthentication(installation.authenticationFingerprint);
          if (installation.fingerprint === checkedFingerprint && Date.now() - checkedAt < 30000) {
            return structuredClone(descriptor);
          }

          const compatibility = classifyProviderInstallation({
            ...installation,
            providerId: 'codex',
          });
          if (compatibility.classification === 'unsupported') {
            throw new ProviderUnavailableError('KNOWN_INCOMPATIBILITY', compatibility.reason);
          }

          const result = await probe({
            ...installation,
            workspace: options.workspace,
            temporaryRoot: options.temporaryRoot,
            signal: bounded,
          });
          inspectedAuthentication = undefined;
          if ((await inspect(bounded)).fingerprint !== installation.fingerprint) {
            continue;
          }

          requireAuthentication(installation.authenticationFingerprint);
          const modes = codexModes.map((mode) => {
            const compatible = compatibilityForExecution(compatibility, mode.mode);
            const supported = result.modes.includes(mode.modeId);
            const enforcement =
              mode.mode === 'unrestricted'
                ? true
                : mode.mode === 'workspace-write'
                  ? result.boundary.write
                  : result.boundary.readOnly;
            const admission = admitProvider(compatible, {
              configured: true,
              authenticated: true,
              protocolVerified: supported,
              executionPolicyChecked: enforcement,
              executionMode: mode.mode,
              managedEffectsAvailable: options.managedWrites,
            });
            let reason: string | undefined;
            if (!supported) {
              reason = 'The installed Codex does not expose this native mode.';
            } else if (isWritingSessionMode(mode.mode) && !options.managedWrites) {
              reason = 'Managed workspace execution is unavailable.';
            } else if (!enforcement) {
              reason = 'Native Codex execution restrictions could not be verified.';
            }

            return {
              modeId: mode.modeId,
              nativeMode: mode.nativeMode,
              title: mode.title,
              mode: mode.mode,
              compatibility: compatible.classification,
              readiness: admission.allowed ? ('ready' as const) : ('unavailable' as const),
              ...(reason ? { reason } : {}),
            };
          });
          descriptor = {
            ...withExecutableFields(descriptor, executableFields(codexExecutable, resolution)),
            models: result.models,
            providerModes: modes,
            // Full access is an explicit owner choice, never the product default. Owners can opt
            // into it per provider in project configuration after reviewing its local-host scope.
            defaultModeId: options.defaultModeId ?? (options.managedWrites ? 'default' : 'plan'),
            modes: options.managedWrites
              ? ['read-only', 'workspace-write', 'unrestricted']
              : ['read-only'],
            readiness: modes.some((mode) => mode.readiness === 'ready') ? 'ready' : 'unavailable',
            compatibility: {
              classification: compatibility.classification,
              protocolProfile: 'codex-app-server-v2',
              ...(installation.version ? { version: installation.version } : {}),
              ...(options.compatibility ? { overrides: options.compatibility } : {}),
            },
          };
          delete descriptor.reason;
          delete descriptor.reasonCode;
          if (descriptor.readiness !== 'ready') {
            descriptor.reason = 'No Codex execution mode is currently available.';
          }

          checkedFingerprint = installation.fingerprint;
          checkedInstallation = installation;
          authentication.verified(installation.authenticationFingerprint);
          checkedAt = Date.now();
          scope = installation.accountScope;

          return structuredClone(descriptor);
        }

        throw new SessionError(
          'PROVIDER_UNAVAILABLE',
          'Codex installation changed repeatedly during discovery.',
        );
      } catch (error) {
        invalidate(error, inspectedAuthentication);

        return structuredClone(descriptor);
      }
    })();
    try {
      return await discovery;
    } finally {
      discovery = undefined;
    }
  }

  async function readyInstallation(signal: AbortSignal) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await refresh(signal);
      if (descriptor.readiness !== 'ready') {
        throw new SessionError(
          descriptor.readiness === 'authenticationRequired'
            ? 'PROVIDER_AUTH_REQUIRED'
            : 'PROVIDER_UNAVAILABLE',
          descriptor.reason ?? 'Codex is unavailable.',
        );
      }

      const current = await inspect(signal).catch((error: unknown) => {
        invalidate(error);

        throw error;
      });
      if (current.fingerprint === checkedFingerprint && current.accountScope === scope) {
        requireAuthentication(current.authenticationFingerprint);

        return current;
      }
    }

    invalidate();

    throw new SessionError('PROVIDER_UNAVAILABLE', 'Codex installation changed before invocation.');
  }

  function validateSelection(selection: Invocation['selection']) {
    const mode = codexMode(selection);
    if (
      descriptor.providerModes?.find((item) => item.modeId === mode.modeId)?.readiness !== 'ready'
    ) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'Requested native Codex mode is unavailable.',
      );
    }

    if (!selection.modelId && !selection.effort) {
      return;
    }

    const model = descriptor.models.find((model) => model.modelId === selection.modelId);
    if (!model) {
      throw new SessionError(
        'MODEL_UNSUPPORTED',
        'Select an available native Codex model before overriding model or effort.',
      );
    }

    if (selection.effort && !model.efforts.includes(selection.effort)) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'Requested Codex effort is unavailable for this model.',
      );
    }
  }

  return {
    telemetryGroups: ['usage', 'limits', 'context'],
    telemetry: {
      refreshableGroups: ['limits'],
      async binding(signal) {
        const current = await inspect(AbortSignal.any([signal, AbortSignal.timeout(10000)]));
        requireAuthentication(current.authenticationFingerprint);

        return {
          accountScope: current.accountScope,
          credentialGeneration: current.authenticationFingerprint,
        };
      },
      async refresh(request, signal) {
        const bounded = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
        if (request.groups.length !== 1 || request.groups[0] !== 'limits') {
          throw new SessionError(
            'CAPABILITY_UNSUPPORTED',
            'Only Codex account limits support a read-only refresh.',
          );
        }

        const installation = await inspect(bounded);
        const matches = (current: typeof installation) =>
          current.accountScope === request.binding.accountScope &&
          current.authenticationFingerprint === request.binding.credentialGeneration;
        if (!matches(installation)) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Codex account binding changed.');
        }

        requireAuthentication(installation.authenticationFingerprint);
        const windows = await (dependencies.readLimits ?? readCodexLimits)({
          ...installation,
          workspace: options.workspace,
          temporaryRoot: options.temporaryRoot,
          signal: bounded,
        });
        const current = await inspect(bounded);
        bounded.throwIfAborted();
        if (!matches(current) || current.fingerprint !== installation.fingerprint) {
          throw new SessionError(
            'PROVIDER_UNAVAILABLE',
            'Codex changed during account telemetry refresh.',
          );
        }

        requireAuthentication(current.authenticationFingerprint);

        return [
          {
            kind: 'measurement',
            metric: 'limits',
            sampleId: 'codex-account-limits',
            value: { windows },
          },
        ];
      },
      checkedBinding() {
        return descriptor.readiness === 'ready' && checkedInstallation && scope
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
          !installation ||
          !scope ||
          installation.accountScope !== binding.accountScope ||
          installation.authenticationFingerprint !== binding.credentialGeneration
        ) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Codex account binding changed.');
        }

        requireAuthentication(installation.authenticationFingerprint);
        const windows = await (dependencies.readLimits ?? readCodexLimits)({
          ...installation,
          workspace: options.workspace,
          temporaryRoot: options.temporaryRoot,
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        });

        return [
          {
            kind: 'measurement',
            metric: 'limits',
            sampleId: 'codex-account-limits',
            value: { windows },
          },
        ];
      },
    },
    nativeContextMode: 'provider-assigned',
    supportsManagedWrites: options.managedWrites === true,
    supportsSessionWorkspaces: true,
    supportsPermissionAllowlist: true,
    describe: () => structuredClone(descriptor),
    refresh,
    contextScope: () => scope,
    async validate(
      selection,
      signal = AbortSignal.timeout(ProviderTimeouts.discoveryMs),
      { productCommandsIn } = {},
    ) {
      if (selection.providerId !== 'codex') {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Codex provider identity is required.');
      }

      const installation = await readyInstallation(signal);
      validateSelection(selection);
      // The sandbox lets no command reach SpecFlow, so an agent whose product commands could not be
      // approved outside it would do its work and then fail to hand it over.
      if (productCommandsIn !== undefined && selection.mode === 'workspace-write') {
        const pathValue = pathOf(withAbsolutePath(installation.environment.values, 'win32'));
        const trust = await productCliTrust({
          pathValue,
          platform: 'win32',
          workspace: productCommandsIn,
          shell: 'powershell',
        });
        const reason = !trust.trusted
          ? trust.reason
          : (await hasPowershell(pathValue ?? ''))
            ? undefined
            : 'PowerShell was not found on PATH.';
        if (reason !== undefined) {
          throw new SessionError(
            'PROVIDER_UNAVAILABLE',
            `Codex cannot hand over its work in this work mode: ${reason}`,
          );
        }
      }
    },
    start(invocation, emit, signal) {
      const context = invocation.executionContext;
      const expectedContextKind = isWritingSessionMode(invocation.selection.mode)
        ? 'workspace-write'
        : 'read-only';
      if (
        (context.kind !== 'read-only' && context.kind !== 'workspace-write') ||
        !isAbsolute(context.workspace) ||
        context.workspace.includes('\0') ||
        context.kind !== expectedContextKind ||
        (context.kind === 'workspace-write' &&
          (!options.managedWrites ||
            context.admission.operationId !== invocation.invocationId ||
            resolve(context.admission.workspace) !== resolve(context.workspace)))
      ) {
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'Verified matching workspace execution authority is required.',
        );
      }

      const workspace = context.workspace;
      let fingerprint: string | undefined;
      let launchAuthentication: string | undefined;
      let nativeHome: string | undefined;
      let cliVersion: string | undefined;
      let commandPath: string | undefined;
      let checkProductCli: (() => Promise<ProductCliTrust>) | undefined;
      let dispatched = false;
      const beforeDispatch = invocation.beforeDispatch;

      return createCodexOperation(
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
            fact.kind === 'lost' ||
            (fact.kind === 'outcome' && fact.error?.code === 'TIMEOUT')
          ) {
            // One Turn's lost or timed-out process is no evidence about Codex itself: the last
            // answer stays readable and the next Turn start or catalogue read probes again.
            checkedAt = 0;
          }

          await emit(fact);
        },
        signal,
        {
          workspace,
          home() {
            if (!nativeHome) {
              throw new CodexRpcError('protocol');
            }

            return nativeHome;
          },
          commandPath: () => commandPath,
          cliVersion: () => cliVersion,
          onStopped: (reason) =>
            options.logStop?.(
              reason,
              diagnostics.read(invocation.invocationId)?.text.slice(-loggedErrorOutput),
            ),
          ...(options.logIgnored ? { onIgnored: options.logIgnored } : {}),
          productCli: () =>
            checkProductCli
              ? checkProductCli()
              : Promise.resolve({
                  trusted: false,
                  reason: 'SpecFlow has no product CLI trust information for this Turn.',
                }),
          async beforeInput(operationSignal) {
            const current = await inspect(operationSignal, workspace);
            if (
              current.fingerprint !== fingerprint ||
              current.accountScope !== invocation.providerContext?.scope
            ) {
              throw new SessionError(
                'SESSION_RECOVERY_REQUIRED',
                'Codex installation or account changed before dispatch.',
              );
            }

            requireAuthentication(current.authenticationFingerprint);
          },
          async launch(operationSignal, artifacts) {
            const base = await readyInstallation(operationSignal);
            validateSelection(invocation.selection);
            let installation = base;
            if (resolve(workspace) !== resolve(options.workspace)) {
              const target = await inspect(operationSignal, workspace);
              requireAuthentication(target.authenticationFingerprint);
              if (
                target.sha256 !== base.sha256 ||
                target.home !== base.home ||
                target.accountScope !== scope
              ) {
                throw new SessionError(
                  'PROVIDER_UNAVAILABLE',
                  'Codex installation changed before invocation.',
                );
              }

              installation = target;
            }

            if (installation.accountScope !== invocation.providerContext?.scope) {
              throw new SessionError(
                'SESSION_RECOVERY_REQUIRED',
                'Codex account changed after native context admission.',
              );
            }

            fingerprint = installation.fingerprint;
            launchAuthentication = installation.authenticationFingerprint;
            nativeHome = installation.home;
            cliVersion = installation.version;
            const temporary = await createInvocationScope(
              options.temporaryRoot,
              invocation.invocationId,
            );

            const mergedEnvironment = withRuntimeEntries(installation.environment, {
              ...invocation.runtimeEnvironment?.values,
              ...artifacts?.environment,
            });
            const environment = {
              ...mergedEnvironment,
              values: withAbsolutePath(mergedEnvironment.values, process.platform),
            };
            commandPath = pathOf(environment.values);
            checkProductCli = productCliGuard({
              pathValue: commandPath,
              platform: process.platform,
              workspace,
              shell: 'powershell',
            });

            return launch({
              ...installation,
              environment,
              secrets: [
                ...installation.secrets,
                ...(invocation.runtimeEnvironment?.secrets ?? []),
                ...(artifacts?.secrets ?? []),
              ],
              invocationId: invocation.invocationId,
              scope: temporary,
              cwd: workspace,
              args: codexArguments(
                workspace,
                false,
                invocation.selection,
                artifacts?.settings,
                invocation.webAllowed !== false,
              ),
              signal: operationSignal,
              diagnostics,
              diagnosticStreams: ['stderr'],
              ...(invocation.recordProcess ? { record: invocation.recordProcess } : {}),
            });
          },
        },
      );
    },
  };
}
