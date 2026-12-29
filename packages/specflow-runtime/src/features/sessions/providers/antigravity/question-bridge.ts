import { resolve } from 'node:path';
import type { ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import {
  judgeAgentCliCommand,
  readOnlyAgentPermissionRules,
  type AgentShellFlavour,
} from '@nevo/specflow-contracts/documents';
import type { EmitFact, Invocation } from '../driver';
import { SessionError } from '../../errors';
import { createMcpQuestionTransport } from '../../interactions/mcp/question-transport';
import { McpQuestionTransportLimits } from '../../interactions/mcp/limits';
import { McpQuestionEndpoint } from '../../interactions/mcp/questions';
import { handleArtifactRequest } from '../../turn-artifacts/http';
import { artifactServerName, offeredArtifactTools } from '../../turn-artifacts/tools';
import { stable } from '../../persistence/encoding';
import type { ProductCliTrust } from '../claude/cli-path';
import { commandPathsInsideWorkspace, isWorkspaceRoot } from '../claude/command-paths';
import { acquireWindowsFileAccess, type NativeFileAccess } from '../process/windows-file-access';
import { createAntigravityDiscovery } from './discovery/transport';
import { DiscoveryEndpoint } from './discovery/contract';
import {
  prepareAntigravityPermission,
  validateAntigravityHookBinding,
  type AntigravityPermissionContext,
} from './permissions';

// Native tool steps and JSON-RPC requests have independent capacity budgets.
// Bound the per-invocation replay ledger consistently with the native parser.
export const AntigravityHookLimits = { nativeHookCalls: 1024, activeFileAccess: 32 } as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // A connection may disappear before the canonical respond operation consumes it.
  // Keep the original rejected promise observable without an unhandled rejection.
  void promise.catch(() => undefined);

  return { promise, resolve, reject };
}

/** Native CLI registration and hook policy over the shared invocation transport. */
export async function createAntigravityQuestionBridge(
  options: {
    invocation: Pick<Invocation, 'sessionId' | 'turnId' | 'invocationId' | 'artifacts'>;
    emit: EmitFact;
    signal: AbortSignal;
    onRejected?: (reason: string) => void;
    allowlist?: readonly string[];
    commandShell?: AgentShellFlavour;
    productCli?: () => Promise<ProductCliTrust>;
    permissionContext?: () => AntigravityPermissionContext | undefined;
    discovery?: Pick<
      Parameters<typeof createAntigravityDiscovery>[0],
      'workspace' | 'temporaryRoot' | 'helper' | 'launch'
    >;
  },
  dependencies: { acquireFileAccess?: typeof acquireWindowsFileAccess } = {},
) {
  const nativeCalls = new Set<string>();
  const distrustReported = new Set<string>();
  let admittedNativeCalls = 0;
  const fileAccess = new Map<string, NativeFileAccess>();
  const acquireFileAccess = dependencies.acquireFileAccess ?? acquireWindowsFileAccess;
  const callKey = (body: Record<string, unknown>) =>
    createHash('sha256')
      .update(stable({ step: body.stepIdx, call: body.toolCall }))
      .digest('hex');
  let idle = deferred<void>();
  let nativeIdle = false;
  let hookGeneration = 0;
  let continuationAvailable = true;
  let lastStop:
    { execution: number; generation: number; fullyIdle: boolean; conflicted: boolean } | undefined;
  function expired() {
    return new SessionError('INTERACTION_EXPIRED', 'The native interaction transport expired.');
  }

  function nativeBusy() {
    hookGeneration++;
    if (nativeIdle) {
      nativeIdle = false;
      idle = deferred<void>();
    }
  }

  const { requestBytes, contentRequestBytes } = McpQuestionTransportLimits;
  const { artifacts } = options.invocation;
  let discovery: ReturnType<typeof createAntigravityDiscovery> | undefined;
  const transport = await createMcpQuestionTransport({
    invocation: options.invocation,
    emit: options.emit,
    signal: options.signal,
    onQuestion: nativeBusy,
    onRejected: options.onRejected,
    onClose: () => {
      discovery?.cancel();
      idle.reject(expired());
    },
    extension: {
      paths: {
        '/hooks/pre-tool-use': contentRequestBytes,
        '/hooks/post-tool-use': contentRequestBytes,
        '/hooks/stop': requestBytes,
        ...(options.discovery ? { '/discovery': requestBytes } : {}),
        ...(artifacts ? { '/artifacts': contentRequestBytes } : {}),
      },
      handle(path, envelope, response, request) {
        if (path === '/artifacts' && artifacts) {
          const admitted = () => transport.active && !transport.closed;

          return handleArtifactRequest(artifacts, admitted, envelope, request, response);
        }

        return path === '/discovery' && discovery
          ? discovery.handle(envelope, response)
          : handleHook(path, envelope, response);
      },
    },
  });
  if (options.discovery) {
    discovery = createAntigravityDiscovery({
      ...options.discovery,
      signal: options.signal,
      admitted: () => transport.active && !transport.closed,
      context: () => options.permissionContext?.(),
    });
  }

  function hookJson(response: ServerResponse, value: object) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(value));
  }

  async function handleHook(
    route: string,
    envelope: Record<string, unknown>,
    response: ServerResponse,
  ) {
    const selectedContext = options.permissionContext?.();
    if (!transport.active || transport.closed || options.signal.aborted || !selectedContext) {
      hookJson(response, { decision: 'deny' });

      return;
    }

    const context = Object.freeze({ ...selectedContext });
    const assertCurrent = () => {
      const current = options.permissionContext?.();
      if (
        !transport.active ||
        transport.closed ||
        options.signal.aborted ||
        response.destroyed ||
        current?.nativeSessionId !== context.nativeSessionId ||
        current.nativeTools !== context.nativeTools ||
        current.workspace !== context.workspace ||
        current.writable !== context.writable ||
        current.discoveryEnabled !== context.discoveryEnabled ||
        current.artifactsEnabled !== context.artifactsEnabled ||
        current.webAllowed !== context.webAllowed ||
        current.commandsAllowed !== context.commandsAllowed ||
        current.unrestricted !== context.unrestricted ||
        current.planning !== context.planning
      ) {
        throw expired();
      }
    };

    try {
      const bound = validateAntigravityHookBinding(envelope, context);
      if (route === '/hooks/post-tool-use') {
        const key = callKey(bound);
        const access = fileAccess.get(key);
        if (access) {
          access.close();
          for (const [alias, value] of fileAccess) {
            if (value === access) {
              fileAccess.delete(alias);
            }
          }
        } else if (!nativeCalls.has(key)) {
          throw expired();
        }

        hookJson(response, {});

        return;
      }

      if (route === '/hooks/stop') {
        if (
          typeof bound.fullyIdle !== 'boolean' ||
          !Number.isSafeInteger(bound.executionNum) ||
          (bound.executionNum as number) < 0 ||
          typeof bound.terminationReason !== 'string' ||
          (bound.error !== undefined && typeof bound.error !== 'string')
        ) {
          throw new Error('Invalid native stop evidence.');
        }

        assertCurrent();
        const execution = bound.executionNum as number;
        if (
          lastStop &&
          (execution < lastStop.execution ||
            (execution === lastStop.execution &&
              lastStop.fullyIdle &&
              (hookGeneration !== lastStop.generation || !bound.fullyIdle)) ||
            (execution === lastStop.execution && lastStop.conflicted))
        ) {
          throw new Error('Stale native stop evidence.');
        }

        const ordinaryCompletion =
          (bound.terminationReason === 'NO_TOOL_CALL' ||
            bound.terminationReason === 'model_stop') &&
          (bound.error === undefined || bound.error === '');
        if (!ordinaryCompletion) {
          continuationAvailable = false;
        }

        if (transport.hasPendingInteractions() || fileAccess.size) {
          // Stop is not a permission gate: deny also permits native termination.
          // Only ordinary model completion may re-enter this invocation, once.
          // Never reuse its idle evidence or let a retry buy another continuation.
          const resume = continuationAvailable;
          continuationAvailable = false;
          lastStop = { execution, generation: hookGeneration, fullyIdle: false, conflicted: true };

          hookJson(response, { decision: resume ? 'continue' : 'stop' });

          return;
        }

        lastStop = {
          execution,
          generation: hookGeneration,
          fullyIdle: bound.fullyIdle,
          conflicted: false,
        };
        if (bound.fullyIdle) {
          continuationAvailable = false;
          nativeIdle = true;
          idle.resolve();
        } else if (nativeIdle) {
          nativeIdle = false;
          idle = deferred<void>();
        }

        hookJson(response, { decision: 'stop' });

        return;
      }

      const permission = await prepareAntigravityPermission(envelope, context);
      assertCurrent();
      const key = callKey(bound);
      if (nativeCalls.has(key) || admittedNativeCalls >= AntigravityHookLimits.nativeHookCalls) {
        throw new Error('Duplicate or excessive native hook.');
      }

      nativeCalls.add(key);
      admittedNativeCalls++;
      nativeBusy();

      if (!permission.interaction) {
        await permission.revalidate();
        assertCurrent();
        if (permission.fileAccess) {
          if (new Set(fileAccess.values()).size >= AntigravityHookLimits.activeFileAccess) {
            throw new Error('Too many native files are still in use.');
          }

          const access = acquireFileAccess(context.workspace, permission.fileAccess.path, {
            directory: false,
            create: permission.fileAccess.create,
          });
          if (access.created) {
            permission.decision.overwrite = { Overwrite: true };
            const call = bound.toolCall as { name: string; args: Record<string, unknown> };
            const updated = callKey({
              ...bound,
              toolCall: { ...call, args: { ...call.args, Overwrite: true } },
            });
            if (updated !== key && nativeCalls.has(updated)) {
              access.close();

              throw new Error('Effective native arguments belong to an earlier call.');
            }

            // The rewritten arguments identify this same operation, including
            // after its PostToolUse receipt has released the native handles.
            nativeCalls.add(updated);
            fileAccess.set(updated, access);
          }

          fileAccess.set(key, access);
        }

        hookJson(response, permission.decision);

        return;
      }

      if (
        options.allowlist &&
        options.commandShell &&
        permission.interaction.kind === 'permission' &&
        permission.interaction.action?.operation === 'command'
      ) {
        const { command, cwd } = permission.interaction.action;
        const shell = options.commandShell;
        // Plan changes nothing without the owner: only reads. The one file a read may leave is
        // the semantic index, which `docs search` may refresh.
        const rules = context.planning
          ? readOnlyAgentPermissionRules(options.allowlist)
          : options.allowlist;
        const judgement = judgeAgentCliCommand(command, rules, { shell });
        if (
          judgement.kind === 'allowlisted' &&
          (!context.planning || judgement.paths.outputs.length === 0) &&
          (await isWorkspaceRoot(resolve(context.workspace, cwd), context.workspace, shell)) &&
          (judgement.paths.cd === undefined ||
            (await isWorkspaceRoot(judgement.paths.cd, context.workspace, shell))) &&
          (await commandPathsInsideWorkspace(
            judgement.paths,
            context.workspace,
            process.platform,
            undefined,
            shell,
          ))
        ) {
          await permission.revalidate();
          assertCurrent();
          const trust: ProductCliTrust = options.productCli
            ? await options.productCli()
            : {
                trusted: false,
                reason: 'SpecFlow has no product CLI trust information for this Turn.',
              };
          assertCurrent();
          if (!trust.trusted) {
            if (!distrustReported.has(trust.reason)) {
              const noticeKey =
                'auto-approval-off' +
                (distrustReported.size ? ':' + String(distrustReported.size) : '');
              distrustReported.add(trust.reason);
              await options.emit({
                kind: 'work-open',
                key: noticeKey,
                workKind: 'commentary',
                title: 'Product CLI approval off',
              });
              await options.emit({
                kind: 'text',
                key: noticeKey,
                channel: 'commentary',
                text:
                  'Allowlisted product CLI commands are not approved automatically in this Turn: ' +
                  trust.reason,
                notice: 'warning',
              });
            }
          } else {
            assertCurrent();
            hookJson(response, { decision: 'auto_approve' });

            return;
          }
        }
      }

      try {
        const answer = await transport.requestInteraction({
          keyPrefix: 'antigravity-permission',
          interaction: permission.interaction,
          title:
            permission.interaction.action?.operation === 'command' ? 'run_command' : 'Permission',
          ...(permission.interaction.action?.operation === 'command'
            ? { operation: 'command' as const }
            : {}),
          response,
          revalidate: async (signal) => {
            signal.throwIfAborted();
            assertCurrent();
            await permission.revalidate();
            signal.throwIfAborted();
            assertCurrent();
          },
          encodeResponse(answer) {
            if (answer.kind !== 'permission') {
              throw new SessionError(
                'INTERACTION_RESPONSE_INVALID',
                'Expected a permission response.',
              );
            }

            return JSON.stringify({
              decision: answer.decision === 'allow' ? 'auto_approve' : 'deny',
            });
          },
        });
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(answer);
      } catch (error) {
        options.onRejected?.(
          `Antigravity interaction failed on ${route}: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
        if (!response.destroyed && !response.headersSent) {
          hookJson(response, { decision: 'deny' });
        }
      }
    } catch (error) {
      const toolCall =
        envelope.toolCall && typeof envelope.toolCall === 'object'
          ? (envelope.toolCall as Record<string, unknown>)
          : undefined;
      const toolName = typeof toolCall?.name === 'string' ? toolCall.name : 'none';
      const argKeys =
        toolCall?.args && typeof toolCall.args === 'object' && !Array.isArray(toolCall.args)
          ? Object.keys(toolCall.args).join(',')
          : '';
      options.onRejected?.(
        `Antigravity hook denied on ${route} (tool=${toolName}, argKeys=[${argKeys}]): ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      if (!response.destroyed && !response.headersSent) {
        hookJson(response, { decision: 'deny' });
      }
    }
  }

  const { serverName, toolName } = McpQuestionEndpoint;

  return {
    configuration: {
      mcpServers: {
        ...(discovery
          ? {
              [DiscoveryEndpoint.serverName]: {
                serverUrl: transport.endpoint.baseUrl + '/discovery',
                headers: { Authorization: transport.endpoint.authorization },
                enabledTools: [...DiscoveryEndpoint.tools],
                timeoutSeconds: 15,
              },
            }
          : {}),
        ...(artifacts
          ? {
              [artifactServerName]: {
                serverUrl: transport.endpoint.baseUrl + '/artifacts',
                headers: { Authorization: transport.endpoint.authorization },
                enabledTools: [...offeredArtifactTools(artifacts)],
                timeoutSeconds: 30,
              },
            }
          : {}),
        [serverName]: {
          serverUrl: transport.endpoint.baseUrl + '/mcp',
          headers: { Authorization: transport.endpoint.authorization },
          enabledTools: [toolName],
          timeoutSeconds: -1,
        },
      },
    },
    permissionRule: 'mcp(' + serverName + '/' + toolName + ')',
    discoveryPermissionRules: discovery
      ? DiscoveryEndpoint.tools.map(
          (name) => 'mcp(' + DiscoveryEndpoint.serverName + '/' + name + ')',
        )
      : [],
    artifactPermissionRules: offeredArtifactTools(artifacts).map(
      (name) => 'mcp(' + artifactServerName + '/' + name + ')',
    ),
    nativeHookClientConfiguration: {
      baseUrl: transport.endpoint.baseUrl,
      token: transport.endpoint.authorization,
    },
    async awaitNativeIdle(signal: AbortSignal) {
      signal.throwIfAborted();
      if (transport.closed) {
        throw expired();
      }

      if (nativeIdle) {
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason instanceof Error ? signal.reason : expired());
        signal.addEventListener('abort', abort, { once: true });
        void idle.promise
          .then(resolve, reject)
          .finally(() => signal.removeEventListener('abort', abort));
      });
    },

    disableContinuation() {
      continuationAvailable = false;
    },
    activate: () => transport.activate(),
    respond: transport.respond,
    releaseFileAccess() {
      for (const access of new Set(fileAccess.values())) {
        access.close();
      }

      fileAccess.clear();
    },
    async close() {
      await Promise.all([transport.close(), discovery?.close()]);
    },
    processSettlementVerified: () => discovery?.processSettlementVerified() ?? true,
    done: transport.done,
  };
}
