import { isWritingSessionMode } from '@nevo/specflow-contracts/sessions';
import { judgeAgentCliCommand } from '@nevo/specflow-contracts/documents';
import {
  NATIVE_RESUME_REFUSED_REASON,
  type RespondInteraction,
  type TurnStop,
} from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../../persistence/protocol';
import { SessionError } from '../../errors';
import { createUnknownCodexOutput } from './unknown-output';
import {
  abortedStop,
  isFrameTooLarge,
  nativeName,
  outputEndedStop,
  stopDetails,
  stoppedOutcome,
  turnStop,
} from '../stop';
import {
  ProviderTimeouts,
  type EmitFact,
  type Invocation,
  type ProviderOperation,
} from '../driver';
import type { ProductCliTrust } from '../claude/cli-path';
import {
  commandPathsInsideWorkspace,
  isWorkspaceRoot,
  repositoryEntry,
} from '../claude/command-paths';
import type { launchOwnedProcess } from '../process';
import { ProviderProcessError } from '../process';
import { artifactServerName } from '../../turn-artifacts/tools';
import { webContentRule } from '../../web-access/rule';
import { createCodexRpc, CodexRpcError, rpcObject, type RpcId, type RpcMessage } from './rpc';
import {
  initializeCodex,
  codexMetadata,
  codexThreadSettings,
  verifyCodexThread,
  codexModels,
} from './connection';
import {
  asksForArtifactTool,
  createCodexArtifactChannel,
  type CodexArtifactLaunch,
} from './artifact-channel';
import { powershellScript, productCommandNote } from './command-shell';
import { codexMode, codexSandbox } from './modes';
import { createCodexProtocol, knownCodexNotification } from './protocol';
import { codexLimitUpdate } from './telemetry';
import { prepareCodexQuestions } from './questions';
import { prepareCodexPermission } from './permissions';
import { createHash } from 'node:crypto';

type Process = Pick<
  Awaited<ReturnType<typeof launchOwnedProcess>>,
  'write' | 'lines' | 'endedMidLine' | 'dispose'
>;
type Questions =
  ReturnType<typeof prepareCodexQuestions> | ReturnType<typeof prepareCodexPermission>;
/** For a resumed conversation: Codex runs in a new process, so its earlier command sessions are gone. */
const earlierSessionsGone =
  'This Turn runs in a newly started Codex process. Process IDs and command session handles from ' +
  'earlier Turns are no longer available: do not poll or reuse them. Commands that completed remain ' +
  'completed. For a command that had not finished, inspect the current state and its existing effects ' +
  'before you decide whether to run it again.';

export function createCodexOperation(
  invocation: Invocation,
  emit: EmitFact,
  signal: AbortSignal,
  options: {
    workspace: string;
    home(): string;
    /** `artifacts`: what the process needs to reach the artifact tools, if the Turn has them. */
    launch(signal: AbortSignal, artifacts?: CodexArtifactLaunch): Promise<Process>;
    beforeInput?(signal: AbortSignal): Promise<void>;
    /** The `PATH` of the launched Codex and so of its commands; absent: no command is approved. */
    commandPath?(): string | undefined;
    productCli?: () => Promise<ProductCliTrust>;
    /** The version of the launched Codex, once known. */
    cliVersion?(): string | undefined;
    /** The Runtime log: why a dispatched Turn ended without an outcome from Codex. */
    onStopped?: (reason: string) => void;
    /** The Runtime log: a notification or item type SpecFlow does not know, once per name. */
    onIgnored?: (name: string) => void;
  },
): ProviderOperation {
  const context = invocation.providerContext;
  if (!context || !invocation.beforeDispatch) {
    throw new SessionError('SESSION_RECOVERY_REQUIRED', 'Durable provider context is required.');
  }

  let owner: Process | undefined;
  let peer: ReturnType<typeof createCodexRpc> | undefined;
  let artifacts: Awaited<ReturnType<typeof createCodexArtifactChannel>> | undefined;
  let protocol: ReturnType<typeof createCodexProtocol> | undefined;
  let nativeThreadId: string | undefined;
  let expectedModelId: string | undefined;
  /** The last message Codex sent, by its method, and the one being handled now. */
  let lastMethod: string | undefined;
  let reading: string | undefined;
  const unknownOutput = createUnknownCodexOutput(emit, options.onIgnored);

  let closed = false;
  let dispatched = false;
  let sequence = 0;
  let limitOrdinal = 0;
  const distrustReported = new Set<string>();
  let pendingOutcome: Extract<DriverFact, { kind: 'outcome' }> | undefined;
  let lost = false;
  const settlement = Promise.withResolvers<Awaited<NonNullable<ProviderOperation['settlement']>>>();
  let terminal!: () => void;
  const terminalPromise = new Promise<void>((resolve) => {
    terminal = resolve;
  });
  const groups = new Map<RpcId, Questions>();
  const pending = new Map<string, { requestId: RpcId; group: Questions; index: number }>();
  const seen = new Map<RpcId, string>();
  const controller = new AbortController();
  const operationSignal = controller.signal;
  let interruptSent = false;
  let cancellationDeadline: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    if (closed) {
      return;
    }

    if (!dispatched) {
      controller.abort(signal.reason);

      return;
    }

    cancellationDeadline ??= setTimeout(() => controller.abort('interrupt-timeout'), 5000);
    cancellationDeadline.unref();
    if (interruptSent || !peer || !protocol?.turnId) {
      return;
    }

    interruptSent = true;
    // Never await a client RPC inside the inbound reader: its reply uses that reader.
    void peer
      .request(
        'turn/interrupt',
        { threadId: nativeThreadId, turnId: protocol.turnId },
        operationSignal,
      )
      .catch(() => controller.abort('interrupt-failed'));
  }

  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) {
    cancel();
  }

  const publish: EmitFact = async (fact) => {
    if (fact.kind === 'outcome') {
      pendingOutcome = fact;
      terminal();
    } else {
      await emit(fact);
      if (fact.kind === 'lost') {
        lost = true;
      }
    }
  };

  async function expire(requestId: RpcId) {
    const group = groups.get(requestId);
    if (!group) {
      return;
    }

    groups.delete(requestId);
    for (const question of group.questions) {
      pending.delete(question.key);
      await emit({ kind: 'interaction-expired', key: question.key });
    }
  }

  const done = (async () => {
    let deadline = setTimeout(
      () => controller.abort('launch-timeout'),
      ProviderTimeouts.discoveryMs,
    );
    deadline.unref();
    let failure: unknown;
    /** The root's `.git` before the agent could do anything. */
    let repository: string | undefined;
    try {
      if (invocation.artifacts) {
        artifacts = await createCodexArtifactChannel({
          port: invocation.artifacts,
          admitted: () => dispatched && !closed,
          onError: () => options.onIgnored?.('failed artifact request'),
        });
      }

      repository = await repositoryEntry(options.workspace);
      owner = await options.launch(operationSignal, artifacts?.launch);
      clearTimeout(deadline);
      deadline = setTimeout(
        () => controller.abort('initialize-timeout'),
        ProviderTimeouts.initializeMs,
      );
      deadline.unref();
      const handle = async (message: RpcMessage) => {
        if (message.id !== undefined) {
          if (
            artifacts &&
            asksForArtifactTool(message) &&
            message.params.threadId === nativeThreadId
          ) {
            await peer!.reply(message.id, { action: 'accept', content: null, _meta: null });

            return;
          }

          if (
            !protocol?.turnId ||
            message.params.threadId !== nativeThreadId ||
            message.params.turnId !== protocol.turnId
          ) {
            await peer!.reject(message.id);

            throw new CodexRpcError('protocol');
          }

          const hash = createHash('sha256').update(JSON.stringify(message)).digest('hex');
          if (seen.has(message.id)) {
            if (seen.get(message.id) !== hash) {
              throw new CodexRpcError('protocol');
            }

            return;
          }

          if (seen.size >= 1024) {
            throw new CodexRpcError('capacity');
          }

          seen.set(message.id, hash);
          if (message.method === 'item/commandExecution/requestApproval') {
            const path = options.commandPath?.();
            const command =
              typeof message.params.command === 'string' && path !== undefined
                ? powershellScript(message.params.command, path)
                : undefined;
            const requestCwd =
              typeof message.params.cwd === 'string' ? message.params.cwd : undefined;
            const shell = 'powershell';
            // Not input for a running terminal, and not a command for another machine.
            const startsHere =
              (message.params.kind === undefined || message.params.kind === 'command') &&
              (message.params.environmentId == null || message.params.environmentId === 'local');
            const availableDecisions = message.params.availableDecisions;
            const acceptAvailable =
              availableDecisions === undefined ||
              (Array.isArray(availableDecisions) && availableDecisions.includes('accept'));
            const noExtraPermissions =
              message.params.additionalPermissions == null &&
              message.params.networkApprovalContext == null;
            const judgement =
              invocation.selection.mode === 'workspace-write' &&
              invocation.permissions &&
              command &&
              startsHere &&
              acceptAvailable &&
              noExtraPermissions
                ? judgeAgentCliCommand(command, invocation.permissions.allow, { shell })
                : undefined;
            if (
              judgement?.kind === 'allowlisted' &&
              requestCwd !== undefined &&
              (await isWorkspaceRoot(requestCwd, options.workspace, shell)) &&
              (await isWorkspaceRoot(judgement.paths.cd ?? requestCwd, options.workspace, shell)) &&
              repository !== undefined &&
              (await repositoryEntry(options.workspace)) === repository &&
              // Each command is a new shell started in the request's folder, without a profile.
              (await commandPathsInsideWorkspace(
                { cd: requestCwd, ...judgement.paths },
                options.workspace,
                process.platform,
                undefined,
                shell,
              ))
            ) {
              const trust: ProductCliTrust = options.productCli
                ? await options.productCli()
                : {
                    trusted: false,
                    reason: 'SpecFlow has no product CLI trust information for this Turn.',
                  };
              if (!trust.trusted) {
                if (!distrustReported.has(trust.reason)) {
                  const key =
                    'auto-approval-off' +
                    (distrustReported.size ? ':' + String(distrustReported.size) : '');
                  distrustReported.add(trust.reason);
                  await emit({
                    kind: 'work-open',
                    key,
                    workKind: 'commentary',
                    title: 'Product CLI approval off',
                  });
                  await emit({
                    kind: 'text',
                    key,
                    channel: 'commentary',
                    text:
                      'Allowlisted product CLI commands are not approved automatically in this Turn: ' +
                      trust.reason,
                    notice: 'warning',
                  });
                }
              } else {
                await peer!.reply(message.id, { decision: 'accept' });

                return;
              }
            }

            await peer!.reply(message.id, { decision: 'decline' });
            await emit({
              kind: 'text',
              key: 'permission-policy:' + ++sequence,
              channel: 'commentary',
              text: 'Codex requested permissions beyond the managed execution policy; the request was denied.',
              notice: 'warning',
            });

            return;
          }

          if (
            message.method === 'item/fileChange/requestApproval' &&
            (!isWritingSessionMode(invocation.selection.mode) ||
              (invocation.selection.mode !== 'unrestricted' && message.params.grantRoot != null))
          ) {
            await peer!.reply(message.id, { decision: 'decline' });
            await emit({
              kind: 'text',
              key: 'permission-policy:' + ++sequence,
              channel: 'commentary',
              text: 'Codex requested permissions beyond the managed execution policy; the request was denied.',
              notice: 'warning',
            });

            return;
          }

          let group: Questions;
          try {
            if (message.method === 'item/tool/requestUserInput') {
              group = prepareCodexQuestions(message.params, ++sequence);
            } else if (
              message.method === 'item/fileChange/requestApproval' &&
              typeof message.params.itemId === 'string'
            ) {
              group = prepareCodexPermission(
                protocol.patchTargets(message.params.itemId) ?? [],
                ++sequence,
              );
            } else {
              await peer!.reject(message.id);

              throw new CodexRpcError('protocol');
            }
          } catch (error) {
            if (error instanceof SessionError && error.code === 'CAPABILITY_UNSUPPORTED') {
              await peer!.reject(message.id);

              return;
            }

            throw error;
          }

          if (pending.size + group.questions.length > 32) {
            throw new CodexRpcError('capacity');
          }

          groups.set(message.id, group);
          for (const [index, question] of group.questions.entries()) {
            pending.set(question.key, { requestId: message.id, group, index });
            await emit({
              kind: 'work-open',
              key: question.key,
              workKind: 'interaction',
              title:
                question.interaction.kind === 'permission' ? 'Codex permission' : 'Codex question',
            });
            await emit({ kind: 'interaction', ...question });
          }

          return;
        }

        if (message.method === 'serverRequest/resolved') {
          const requestId = message.params.requestId;
          if (typeof requestId !== 'string' && typeof requestId !== 'number') {
            throw new CodexRpcError('protocol');
          }

          await expire(requestId);

          return;
        }

        if (message.method === 'thread/settings/updated') {
          if (!nativeThreadId || message.params.threadId !== nativeThreadId || !expectedModelId) {
            throw new CodexRpcError('protocol');
          }

          const settings = rpcObject(message.params.threadSettings);
          verifyCodexThread(
            {
              ...settings,
              sandbox: settings.sandboxPolicy,
              thread: { id: nativeThreadId, ephemeral: false },
            },
            options.workspace,
            nativeThreadId,
            invocation.selection,
          );
          const collaboration = rpcObject(settings.collaborationMode);
          const collaborationSettings = rpcObject(collaboration.settings);
          if (
            settings.model !== expectedModelId ||
            settings.modelProvider !== 'openai' ||
            collaboration.mode !== codexMode(invocation.selection).nativeMode ||
            collaborationSettings.model !== expectedModelId ||
            (invocation.selection.effort && settings.effort !== invocation.selection.effort)
          ) {
            throw new CodexRpcError('protocol');
          }

          return;
        }

        if (message.method === 'account/rateLimits/updated' && message.id === undefined) {
          const windows = codexLimitUpdate(message.params);
          if (windows.length) {
            await emit({
              kind: 'measurement',
              metric: 'limits',
              sampleId: 'codex-rate-limits:' + ++limitOrdinal,
              windowUpdate: true,
              value: { windows },
            });
          }

          return;
        }

        if (
          message.method === 'mcpServer/startupStatus/updated' &&
          message.params.name === artifactServerName &&
          message.params.status !== 'failed'
        ) {
          return;
        }

        if (codexMetadata(message)) {
          return;
        }

        if (message.method === 'remoteControl/status/changed') {
          // Remote control of this app-server is never enabled by SpecFlow.
          throw new CodexRpcError('protocol');
        }

        // thread/resume can publish the previous native Turn's usage before its
        // reply. It is a historical snapshot, not a fact for this new invocation.
        // Current-turn cumulative samples are normalized after dispatch below.
        if (
          !dispatched &&
          context.resume &&
          message.method === 'thread/tokenUsage/updated' &&
          message.params.threadId === context.nativeSessionId
        ) {
          return;
        }

        if (!protocol) {
          if (!knownCodexNotification(message.method)) {
            await unknownOutput.notification(message);

            return;
          }

          throw new CodexRpcError('protocol');
        }

        if (message.method === 'turn/completed' && groups.size) {
          throw new CodexRpcError('protocol');
        }

        await protocol.accept(message);
        if (signal.aborted) {
          cancel();
        }
      };

      peer = createCodexRpc(owner, async (message) => {
        lastMethod = message.method;
        reading = messageName(message);
        await handle(message);
        reading = undefined;
      });
      await initializeCodex(
        peer,
        operationSignal,
        options.home(),
        options.workspace,
        artifacts !== undefined,
      );
      const account = rpcObject(
        await peer.request('account/read', { refreshToken: false }, operationSignal),
      );
      if (rpcObject(account.account).type !== 'chatgpt') {
        throw new SessionError(
          'PROVIDER_AUTH_REQUIRED',
          'Codex ChatGPT authentication is required.',
        );
      }

      const models = await codexModels(peer, operationSignal);
      const mode = codexMode(invocation.selection);
      const settings = {
        ...codexThreadSettings(
          options.workspace,
          invocation.selection.modelId,
          invocation.selection,
        ),
        // Codex shows its model no instructions of an MCP server.
        developerInstructions: webContentRule,
      };
      const response = context.resume
        ? await resumeCodexThread(
            () =>
              peer!.request(
                'thread/resume',
                { ...settings, threadId: context.nativeSessionId, excludeTurns: true },
                operationSignal,
              ),
            context.nativeSessionId,
          )
        : await peer.request('thread/start', { ...settings, ephemeral: false }, operationSignal);
      const threadId = verifyCodexThread(
        response,
        options.workspace,
        context.resume ? context.nativeSessionId : undefined,
        invocation.selection,
      );
      const modelId = rpcObject(response).model;
      const model = models.find((item) => item.modelId === modelId);
      if (!model || (invocation.selection.modelId && modelId !== invocation.selection.modelId)) {
        throw new SessionError(
          'MODEL_UNSUPPORTED',
          'Codex did not select the requested available model.',
        );
      }

      expectedModelId = model.modelId;
      if (invocation.selection.effort && !model.efforts.includes(invocation.selection.effort)) {
        throw new SessionError(
          'CAPABILITY_UNSUPPORTED',
          'Requested Codex effort is unavailable for this model.',
        );
      }

      nativeThreadId = threadId;
      await emit({ kind: 'correlation', providerSessionId: threadId });
      await emit({ kind: 'model', model: model.modelId });
      protocol = createCodexProtocol(
        publish,
        threadId,
        !context.resume,
        options.workspace,
        isWritingSessionMode(mode.mode),
        { turnId: invocation.turnId, modelId: model.modelId },
        unknownOutput,
      );
      await options.beforeInput?.(operationSignal);
      signal.throwIfAborted();
      await invocation.beforeDispatch!();
      operationSignal.throwIfAborted();
      dispatched = true;
      signal.throwIfAborted();
      const notes = [
        ...(context.resume ? [earlierSessionsGone] : []),
        ...(invocation.permissions && mode.mode === 'workspace-write' ? [productCommandNote] : []),
      ];
      const started = rpcObject(
        await peer.request(
          'turn/start',
          {
            threadId,
            clientUserMessageId: invocation.turnId,
            cwd: options.workspace,
            input: [{ type: 'text', text: invocation.request.message, text_elements: [] }],
            approvalPolicy: mode.approval,
            approvalsReviewer: 'user',
            sandboxPolicy: codexSandbox(options.workspace, mode),
            collaborationMode: {
              mode: mode.nativeMode,
              settings: {
                model: model.modelId,
                reasoning_effort: invocation.selection.effort ?? null,
                // `null` keeps Codex's own instructions of the mode; a text would replace them.
                developer_instructions: null,
              },
            },
            ...(notes.length > 0
              ? {
                  additionalContext: {
                    'nevo-specflow': { kind: 'application', value: notes.join('\n') },
                  },
                }
              : {}),
            ...(invocation.selection.modelId ? { model: invocation.selection.modelId } : {}),
            ...(invocation.selection.effort ? { effort: invocation.selection.effort } : {}),
          },
          operationSignal,
        ),
      );
      const turn = rpcObject(started.turn);
      protocol.bindTurn(turn.id);
      if (signal.aborted) {
        cancel();
      }

      if (!['inProgress', 'completed', 'failed', 'interrupted'].includes(String(turn.status))) {
        throw new CodexRpcError('protocol');
      }

      clearTimeout(deadline);
      await Promise.race([
        terminalPromise,
        peer.done.then(() => {
          throw new CodexRpcError('transport');
        }),
      ]);
    } catch (error) {
      failure = error;
    } finally {
      clearTimeout(deadline);
      closed = true;
      clearTimeout(cancellationDeadline);
      signal.removeEventListener('abort', cancel);
      void artifacts?.close();
      // Read before closing: afterwards the connection ends because SpecFlow closed it.
      const ended = peer?.ended;
      const disposition = peer
        ? await peer.close().catch(() => undefined)
        : owner
          ? await owner.dispose().catch(() => undefined)
          : undefined;
      const unknown =
        (owner !== undefined && disposition?.process.state !== 'stopped') ||
        (failure instanceof ProviderProcessError &&
          failure.cleanup.some((issue) => issue.code === 'PROCESS_NOT_STOPPED'));
      const evidence = {
        lastMethod,
        cliVersion: options.cliVersion?.(),
        exit: disposition?.exit,
      };
      // SpecFlow refused Codex's output and stopped the process itself, and the tree is proven
      // ended: the outcome is known (interrupted, by SpecFlow), not an uncertain one (ADR 0027).
      let refused = false;
      let stop: TurnStop | undefined;
      if (dispatched && !(pendingOutcome && !lost)) {
        if (unknown) {
          stop = turnStop('unknown', undefined, evidence);
        } else {
          const cause = signal.aborted
            ? { ...abortedStop(signal.reason, 'Codex'), refused: false }
            : codexStopCause(ended, failure, reading, disposition);
          refused = cause.refused && !lost;
          stop = turnStop(cause.by, cause.detail, evidence);
        }

        if (stop.by !== 'owner') {
          options.onStopped?.(stop.detail ?? 'Codex process-tree settlement is unknown.');
        }
      }

      let result: Extract<DriverFact, { kind: 'outcome' }> | undefined;
      if (!unknown && pendingOutcome && !lost) {
        result = pendingOutcome;
      } else if (refused && stop?.detail) {
        result = {
          kind: 'outcome',
          outcome: 'interrupted',
          error: { code: 'INTERRUPTED', message: stop.detail, stop },
        };
      } else if (!unknown && signal.aborted) {
        result = { kind: 'outcome', ...stoppedOutcome(signal.reason) };
      } else if (!unknown && !dispatched) {
        result = {
          kind: 'outcome',
          outcome: 'failed',
          error:
            failure instanceof SessionError
              ? {
                  code: failure.code,
                  message: failure.message,
                  ...(failure.details?.reason === NATIVE_RESUME_REFUSED_REASON
                    ? { reason: NATIVE_RESUME_REFUSED_REASON }
                    : {}),
                }
              : {
                  code: 'PROVIDER_UNAVAILABLE',
                  message: 'Codex could not initialize the requested operation.',
                },
        };
      }

      settlement.resolve({
        process: unknown ? 'unknown' : 'stopped',
        source: unknown
          ? 'unverified'
          : pendingOutcome && !lost
            ? 'native-result'
            : refused
              ? 'host-stopped'
              : !dispatched
                ? 'not-started'
                : signal.aborted
                  ? 'forced-stop'
                  : 'unverified',
        ...(result ? { result } : {}),
        ...(stop ? { stop } : {}),
      });
      for (const requestId of [...groups.keys()]) {
        await expire(requestId);
      }

      pending.clear();
      seen.clear();
      if (unknown) {
        await emit({
          kind: 'lost',
          message: 'Codex process-tree settlement is unknown.',
          ...(stop ? { stop } : {}),
        });
      } else if (result) {
        try {
          if (refused) {
            // What Codex said before SpecFlow stopped it stays, ahead of the reason.
            await protocol?.flush();
          }

          if (result.error) {
            await emit({
              kind: 'text',
              key: 'provider-error',
              channel: 'commentary',
              text: result.error.message,
              notice: 'error',
              error: result.error,
            });
          }
        } finally {
          // The outcome and its reason are recorded even when a text before them cannot be stored.
          await emit(result);
        }
      } else if (protocol) {
        await protocol.end(stop);
      } else {
        await emit({ kind: 'lost', message: 'Codex operation outcome is unknown.' });
      }
    }
  })();

  return {
    done,
    settlement: settlement.promise,
    async respond(key: string, response: RespondInteraction) {
      const entry = pending.get(key);
      if (closed || !entry || !peer) {
        throw new SessionError('INTERACTION_EXPIRED', 'The native question expired.');
      }

      const answer = entry.group.respond(entry.index, response);
      pending.delete(key);
      if (answer) {
        let delivered = false;
        await peer.reply(entry.requestId, answer, () => {
          delivered = groups.has(entry.requestId);

          return delivered;
        });
        groups.delete(entry.requestId);

        return {
          deliveredKeys: delivered ? entry.group.questions.map((question) => question.key) : [],
        };
      }

      return { deliveredKeys: [] };
    },
  };
}

/** A message by its identifiers only, for the reason of a refusal: its method and item type. */
function messageName({ method, params }: RpcMessage): string {
  const item = params.item;
  const type =
    typeof item === 'object' && item !== null
      ? nativeName((item as Record<string, unknown>).type)
      : undefined;

  return (nativeName(method) ?? 'last') + (type ? ` (${type})` : '');
}

/**
 * Who ended a dispatched operation that no stop request ended, from why reading Codex's output
 * ended (`ended`) or, while it was still read, why the operation failed (`failure`). `refused`:
 * SpecFlow rejected Codex's output (while handling the message `reading`) and stopped the process.
 */
function codexStopCause(
  ended: { readonly error?: unknown } | undefined,
  failure: unknown,
  reading: string | undefined,
  disposition: Parameters<typeof outputEndedStop>[1],
): { by: TurnStop['by']; detail: string; refused: boolean } {
  const details = stopDetails('Codex');
  const error = ended ? ended.error : failure;
  if (error === undefined) {
    return { ...outputEndedStop('Codex', disposition), refused: false };
  }

  if (error instanceof SyntaxError) {
    return {
      by: 'specflow',
      detail: details.rejected + ' It sent a line that is not JSON.',
      refused: true,
    };
  }

  if (isFrameTooLarge(error)) {
    return { by: 'specflow', detail: details.tooLarge, refused: true };
  }

  if (error instanceof ProviderProcessError) {
    return { by: 'unknown', detail: details.connection, refused: false };
  }

  if (error instanceof CodexRpcError) {
    switch (error.kind) {
      case 'protocol':
      case 'capacity': {
        const what =
          error.detail ??
          (reading ? `SpecFlow could not accept its ${reading} message.` : undefined);

        return {
          by: 'specflow',
          detail: what ? details.rejected + ' ' + what : details.rejected,
          refused: true,
        };
      }

      case 'timeout':
      case 'cancelled':
        return {
          by: 'specflow',
          detail: 'Codex did not confirm the start of the Turn in time, so SpecFlow stopped it.',
          refused: false,
        };
      case 'remote':
        return {
          by: 'specflow',
          detail: `Codex refused to start the Turn${error.remoteCode === undefined ? '' : ` (error code ${String(error.remoteCode)})`}, so SpecFlow stopped its process.`,
          refused: false,
        };
      case 'transport':
        return { by: 'unknown', detail: details.connection, refused: false };
    }
  }

  return { by: 'specflow', detail: details.internal, refused: false };
}

/** JSON-RPC's invalid request: what Codex answers a `thread/resume` it does not honour. */
const invalidRequest = -32600;

/**
 * `thread/resume` of the Session's persisted thread, classified by its phase, never by text
 * (ADR 0036): Codex answering the resume request itself with JSON-RPC `-32600` (a missing thread or
 * rollout, or an id it does not accept; recorded with Codex 0.167, docs/reference/providers/codex-provider.md),
 * or resuming another thread than the one asked for, refuses the resume. The other thread is never
 * bound. Any other failure stays as it was.
 */
export async function resumeCodexThread(
  resume: () => Promise<unknown>,
  threadId: string,
): Promise<unknown> {
  const refused = () =>
    new SessionError('PROVIDER_UNAVAILABLE', 'Codex did not resume the thread of this Session.', {
      reason: NATIVE_RESUME_REFUSED_REASON,
    });
  let response: unknown;
  try {
    response = await resume();
  } catch (error) {
    if (
      error instanceof CodexRpcError &&
      error.kind === 'remote' &&
      error.remoteCode === invalidRequest
    ) {
      throw refused();
    }

    throw error;
  }

  const thread = rpcObject(rpcObject(response).thread);
  if (typeof thread.id === 'string' && thread.id !== threadId) {
    throw refused();
  }

  return response;
}
