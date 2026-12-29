import { randomUUID, createHash } from 'node:crypto';
import { isWritingSessionMode } from '@nevo/specflow-contracts/sessions';
import { judgeAgentCliCommand } from '@nevo/specflow-contracts/documents';
import type { RespondInteraction, TurnStop } from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../../persistence/protocol';
import { SessionError } from '../../errors';
import {
  abortedStop,
  isFrameTooLarge,
  outputEndedStop,
  stopDetails,
  stoppedOutcome,
  turnStop,
} from '../stop';
import type { EmitFact, Invocation, ProviderOperation } from '../driver';
import { ProviderTimeouts } from '../driver';
import type { launchOwnedProcess } from '../process';
import { ProviderProcessError } from '../process';
import {
  claudeFrameName,
  createClaudeProtocol,
  ignoredClaudeFrame,
  ClaudeProtocolError,
  claudeToolOperations,
  identifier,
  object,
} from './protocol';
import type { ProductCliTrust } from './cli-path';
import { commandPathsInsideWorkspace, isWorkspaceRoot } from './command-paths';
import { claudeUserMessage } from './requests';
import { prepareClaudeRequest } from './permissions';
import { artifactServerName, offeredArtifactTools } from '../../turn-artifacts/tools';
import { claudeArtifactMessage, createClaudeArtifactChannel } from './artifact-channel';
import { claudeArtifactTools, claudeMode, toolsForClaudeMode } from './modes';
import { answerClaudeWebFetch, claudeWebHooks, claudeWebTools } from './web';
import { claudeToolSubject } from './subjects';
import { nativeToolOperation } from '../tool-operations';

export type ClaudeProcess = Pick<
  Awaited<ReturnType<typeof launchOwnedProcess>>,
  'write' | 'lines' | 'endedMidLine' | 'dispose'
>;
type Questions = Extract<ReturnType<typeof prepareClaudeRequest>, { kind: 'questions' }>;

/**
 * Why a dispatched operation ended without Claude's authoritative result, naming what actually
 * happened. `rejected` is SpecFlow's own stop: once the process tree is proven ended its outcome is
 * known (interrupted, `host-stopped`). The others stay an unknown outcome: Claude ended or the
 * connection failed on their own, and the agent may have changed the workspace.
 */
export const claudeLoss = stopDetails('Claude');

/** Which step of a launch ran out of time; each names its own budget. */
export function timeoutMessage(reason: unknown): string {
  const seconds = (ms: number) => String(Math.round(ms / 1000));
  if (reason === 'initialize-timeout') {
    return `Claude did not answer its initialization within ${seconds(ProviderTimeouts.initializeMs)} s. Send again; if it keeps happening, check that claude starts quickly in a terminal.`;
  }

  if (reason === 'admission-timeout') {
    return `SpecFlow could not verify the Claude installation within ${seconds(ProviderTimeouts.discoveryMs)} s after Claude started. Send again.`;
  }

  return `Claude could not be checked and started within ${seconds(ProviderTimeouts.discoveryMs)} s. Send again.`;
}

/**
 * The loss reason of a refused Claude output: the generic sentence and what exactly was refused, by
 * identifiers only (a restriction, the refused field, or else the frame being read). Undefined for a
 * failure that is not a refusal.
 */
export function rejection(failure: unknown, reading?: string): string | undefined {
  if (failure instanceof SyntaxError) {
    return claudeLoss.rejected + ' It sent a line that is not JSON.';
  }

  if (isFrameTooLarge(failure)) {
    return claudeLoss.tooLarge;
  }

  if (!(failure instanceof ClaudeProtocolError)) {
    return undefined;
  }

  const detail =
    failure.detail ?? (reading ? `SpecFlow could not accept its ${reading} frame.` : undefined);

  return detail ? claudeLoss.rejected + ' ' + detail : claudeLoss.rejected;
}

/** Who ended a dispatched operation that no stop request ended, from why it failed. */
function claudeStopCause(
  failure: unknown,
  reading: string | undefined,
  disposition: Parameters<typeof outputEndedStop>[1],
): { readonly by: TurnStop['by']; readonly detail: string } {
  if (failure === undefined) {
    return outputEndedStop('Claude', disposition);
  }

  if (failure instanceof ProviderProcessError && !isFrameTooLarge(failure)) {
    return { by: 'unknown', detail: claudeLoss.connection };
  }

  return { by: 'specflow', detail: rejection(failure, reading) ?? claudeLoss.internal };
}

/** The request id a control_response SpecFlow writes answers; undefined for any other frame. */
function controlResponseId(frame: unknown): string | undefined {
  if (typeof frame !== 'object' || frame === null) {
    return undefined;
  }

  const { type, response } = frame as { type?: unknown; response?: unknown };
  if (type !== 'control_response' || typeof response !== 'object' || response === null) {
    return undefined;
  }

  const id = (response as { request_id?: unknown }).request_id;

  return typeof id === 'string' ? id : undefined;
}

/** One owner for the bidirectional transport. Waiting for user input never blocks the
 * reader; only persistence and bounded writes apply backpressure. Outcomes are held
 * until process-tree disposal supplies settlement evidence.
 */
export function createClaudeOperation(
  invocation: Invocation,
  emit: EmitFact,
  signal: AbortSignal,
  options: {
    launch(signal: AbortSignal): Promise<ClaudeProcess>;
    initialize(payload: Record<string, unknown>): void | Promise<void>;
    verifyFrame?(frame: Record<string, unknown>): void;
    /**
     * Whether a bare nevo-specflow is still the product CLI trusted at Turn start, asked at each
     * auto-approval decision (see `productCliGuard`). Absent: not trusted, the owner decides.
     */
    productCli?: () => Promise<ProductCliTrust>;
    /** Records why SpecFlow refused Claude's output (the Runtime log); the Turn keeps it too. */
    onRejected?: (reason: string) => void;
    /** The version of the launched Claude, once known. */
    cliVersion?(): string | undefined;
    /** The Runtime log: Claude sent a frame SpecFlow does not know, ignored (once per kind and Turn). */
    onIgnored?: (kind: string) => void;
    /** Workstation-local exact passive frame kinds explicitly ignored without warning. */
    ignoredUnknownFrames?: ReadonlySet<string>;
  },
): ProviderOperation {
  const context = invocation.providerContext;
  if (!context || !invocation.beforeDispatch) {
    throw new SessionError('SESSION_RECOVERY_REQUIRED', 'Durable native context is required.');
  }

  const mode = claudeMode(invocation.selection);
  const web = invocation.webAllowed !== false;
  const pending = new Map<string, { group: Questions; index: number; live: boolean }>();
  const groups = new Map<string, Questions>();
  const seen = new Map<string, string>();
  /**
   * The request ids of Claude's control requests SpecFlow answered (written) and Claude has not
   * echoed yet. Claude echoes each answer back once with `--replay-user-messages` (Claude 2.1.312
   * echoes it as written, a 200 KB answer whole); the echo is matched by its request id only, so
   * its form does not matter. An echo is no new answer; a second echo of the same id is refused.
   */
  const answered = new Set<string>();
  let owner: ClaudeProcess | undefined;
  let closed = false;
  const distrustReported = new Set<string>();
  let initialized = false;
  let dispatched = false;
  let pendingOutcome: Extract<DriverFact, { kind: 'outcome' }> | undefined;
  let lost = false;
  /** The frame being read, by its identifiers, so a refusal can name it. */
  let reading: string | undefined;
  /** The last frame Claude sent, by its identifiers. */
  let lastFrame: string | undefined;
  let stop: TurnStop | undefined;
  let writes = Promise.resolve();
  let queued = 0;
  let queuedBytes = 0;
  const settlement = Promise.withResolvers<Awaited<NonNullable<ProviderOperation['settlement']>>>();
  const internal = new AbortController();
  const operationSignal = internal.signal;
  const initializeId = randomUUID();
  const interruptId = randomUUID();
  /** The uuid of the Turn's own request, which Claude echoes first (`--replay-user-messages`). */
  const requestUuid = randomUUID();
  /**
   * Owner messages written into this Turn (`input`) that Claude has not echoed yet, by their uuid
   * (the message id), in the order written. While any is open, a result is not the Turn's last:
   * Claude takes the message after it and runs on in the same process.
   */
  const inputs = new Map<string, string>();
  /** The owner messages Claude echoed already: an echo again is the same delivery. */
  const echoed = new Set<string>();
  /** Owner messages given before the request was sent: written right after it. */
  const early: unknown[] = [];
  /** False once the Turn's last result was read (or it stops): no input is taken any more. */
  let accepting = true;
  let interruptSent = false;
  let cancellationDeadline: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    if (!dispatched) {
      internal.abort(signal.reason);

      return;
    }

    if (interruptSent || closed) {
      return;
    }

    interruptSent = true;
    accepting = false;
    cancellationDeadline = setTimeout(() => internal.abort('interrupt-timeout'), 2000);
    cancellationDeadline.unref();
    void send({
      type: 'control_request',
      request_id: interruptId,
      request: { subtype: 'interrupt' },
    }).catch(() => internal.abort('interrupt-write-failed'));
  }

  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) {
    cancel();
  }

  async function send(frame: unknown, live: () => boolean = () => true) {
    const line = JSON.stringify(frame) + '\n';
    const bytes = Buffer.byteLength(line);
    if (closed || queued >= 32 || queuedBytes + bytes > 1024 * 1024) {
      throw new ClaudeProtocolError();
    }

    queued++;
    queuedBytes += bytes;
    const write = writes.then(async () => {
      if (closed || operationSignal.aborted || !owner) {
        throw new ClaudeProtocolError();
      }

      if (live()) {
        // Recorded before the write: Claude may echo the answer as soon as it takes it.
        const answer = controlResponseId(frame);
        if (answer !== undefined) {
          answered.add(answer);
        }

        await owner.write(line);
      }
    });
    writes = write.catch(() => undefined);
    try {
      await write;
    } finally {
      queued--;
      queuedBytes -= bytes;
    }
  }

  let answers = Promise.resolve();
  /** The first answer that failed while the Turn ran, and the frame it was for. */
  let unanswered: { readonly error: unknown; readonly frame: string | undefined } | undefined;
  /** One after another: two answers with pictures at once would exceed the budget of `send`. */
  function sendAnswer(frame: Record<string, unknown>, response: unknown): Promise<void> {
    const sent = answers.then(async () => {
      // Nobody waits for the answer of a call that outlived its Turn.
      if (!closed) {
        await send({
          type: 'control_response',
          response: { subtype: 'success', request_id: identifier(frame.request_id), response },
        });
      }
    });
    answers = sent.catch(() => undefined);

    return sent;
  }

  /** For an answer that takes a while: meanwhile Claude goes on, and a Stop is read. */
  function answerLater(frame: Record<string, unknown>, answer: Promise<unknown>): void {
    const asked = reading;
    void answer
      .then((response) => sendAnswer(frame, response))
      .catch((error: unknown) => {
        if (!closed && !operationSignal.aborted) {
          unanswered = { error, frame: asked };
          internal.abort('answer-failed');
        }
      });
  }

  const publish: EmitFact = async (fact) => {
    if (fact.kind === 'outcome') {
      pendingOutcome = fact;
    } else {
      await emit(fact.kind === 'lost' && stop ? { ...fact, stop } : fact);
      if (fact.kind === 'lost') {
        lost = true;
      }
    }
  };

  const protocol = createClaudeProtocol(
    publish,
    context.nativeSessionId,
    [
      ...toolsForClaudeMode(mode),
      ...(web ? claudeWebTools : []),
      ...claudeArtifactTools(offeredArtifactTools(invocation.artifacts)),
    ],
    !context.resume,
    invocation.executionContext.kind === 'no-effects'
      ? undefined
      : invocation.executionContext.workspace,
    options.onIgnored,
    options.ignoredUnknownFrames,
  );
  async function outcome(fact: Extract<DriverFact, { kind: 'outcome' }>) {
    // Safe adapter messages must survive reload through the normal bounded conversation,
    // rather than existing only in a transient Turn event or private diagnostics.
    try {
      if (fact.error) {
        await emit({
          kind: 'text',
          key: 'provider-error',
          channel: 'commentary',
          text: fact.error.message,
          notice: 'error',
          error: fact.error,
        });
      }
    } finally {
      // The outcome and its reason are recorded even when the notice cannot be stored.
      await emit(fact);
    }
  }

  /** Records a control request of Claude; true when it is the same one again. */
  function repeated(frame: Record<string, unknown>, line: string): boolean {
    const requestId = identifier(frame.request_id);
    const hash = createHash('sha256').update(line).digest('hex');
    const previous = seen.get(requestId);
    if (previous !== undefined) {
      if (previous !== hash) {
        throw new ClaudeProtocolError();
      }

      return true;
    }

    if (seen.size >= 1024) {
      throw new ClaudeProtocolError();
    }

    seen.set(requestId, hash);

    return false;
  }

  async function expire(group: Questions) {
    groups.delete(group.requestId);
    for (const question of group.questions) {
      const entry = pending.get(question.key);
      if (entry) {
        entry.live = false;
      }

      pending.delete(question.key);
      await publish({ kind: 'interaction-expired', key: question.key });
    }
  }

  const done = (async () => {
    // Admission/discovery and native initialization have separate deadlines. A
    // cold profile refresh must not consume the subsequent handshake's budget.
    let deadline = setTimeout(() => internal.abort('launch-timeout'), ProviderTimeouts.discoveryMs);
    deadline.unref();
    let failure: unknown;
    let artifacts: Awaited<ReturnType<typeof createClaudeArtifactChannel>> | undefined;
    try {
      artifacts = invocation.artifacts && (await createClaudeArtifactChannel(invocation.artifacts));
      owner = await options.launch(operationSignal);
      clearTimeout(deadline);
      deadline = setTimeout(
        () => internal.abort('initialize-timeout'),
        ProviderTimeouts.initializeMs,
      );
      deadline.unref();
      await send({
        type: 'control_request',
        request_id: initializeId,
        request: {
          subtype: 'initialize',
          ...(artifacts ? { sdkMcpServers: [artifactServerName] } : {}),
          ...(web ? claudeWebHooks(mode) : {}),
        },
      });
      for await (const line of owner.lines()) {
        reading = undefined;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch (error) {
          if (owner.endedMidLine()) {
            // A last line cut off by the end of the output is no frame.
            break;
          }

          throw error;
        }

        const frame = object(parsed);
        reading = claudeFrameName(frame);
        lastFrame = reading;
        if (frame.type === 'control_response') {
          const response = object(frame.response);
          if (
            initialized &&
            interruptSent &&
            response.request_id === interruptId &&
            response.subtype === 'success'
          ) {
            continue;
          }

          // Claude's echo of an answer SpecFlow wrote to one of its requests: not an answer to
          // SpecFlow, nothing to act on, taken once. Any other control response is refused below.
          if (typeof response.request_id === 'string' && answered.delete(response.request_id)) {
            continue;
          }

          if (initialized) {
            throw new ClaudeProtocolError(
              'It answered a control request SpecFlow did not send or no longer waits for.',
            );
          }

          if (response.request_id !== initializeId || response.subtype !== 'success') {
            throw new ClaudeProtocolError('It did not accept its initialization.');
          }

          // Claude answered its handshake: the host's own checks that follow (installation identity,
          // model capabilities) are not Claude's initialization and get their own budget.
          clearTimeout(deadline);
          deadline = setTimeout(
            () => internal.abort('admission-timeout'),
            ProviderTimeouts.discoveryMs,
          );
          deadline.unref();
          await options.initialize(object(response.response));
          initialized = true;
          clearTimeout(deadline);
          operationSignal.throwIfAborted();
          await invocation.beforeDispatch!();
          dispatched = true;
          signal.throwIfAborted();
          operationSignal.throwIfAborted();
          await send(
            claudeUserMessage(invocation.request.message, context.nativeSessionId, requestUuid),
          );
          for (const frame of early.splice(0)) {
            await send(frame);
          }

          continue;
        }

        // A frame SpecFlow does not act on, at any point of the Turn (before system/init too), is
        // ignored by the protocol: it never ends the Turn and never causes an effect.
        if (ignoredClaudeFrame(frame)) {
          await protocol.accept(line);
          continue;
        }

        // Claude connects the artifact server while it starts, before it answers its handshake or
        // reports system/init. Only a call of a tool waits for both checks below.
        const artifactMessage = artifacts && claudeArtifactMessage(frame);
        if (artifactMessage && artifactMessage.method !== 'tools/call') {
          if (!repeated(frame, line)) {
            await sendAnswer(frame, await artifacts!.answer(artifactMessage));
          }

          continue;
        }

        if (!initialized) {
          throw new ClaudeProtocolError();
        }

        // The production driver requires the restricted system/init inventory
        // before admitting any host interaction, including permission requests.
        options.verifyFrame?.(frame);
        if (artifactMessage) {
          if (!repeated(frame, line)) {
            answerLater(frame, artifacts!.answer(artifactMessage));
          }

          continue;
        }

        if (frame.type === 'control_cancel_request') {
          const group = groups.get(identifier(frame.request_id));
          if (group) {
            await expire(group);
          }

          continue;
        }

        if (frame.type === 'control_request') {
          if (repeated(frame, line)) {
            continue;
          }

          const webAnswer = web ? answerClaudeWebFetch(frame) : undefined;
          if (webAnswer) {
            answerLater(frame, webAnswer);
            continue;
          }

          const requestId = identifier(frame.request_id);
          const request = prepareClaudeRequest(
            frame,
            isWritingSessionMode(invocation.selection.mode),
          );
          if (request.kind === 'denied') {
            await send(request.response);
            continue;
          }

          if (pending.size + request.questions.length > 32) {
            throw new ClaudeProtocolError();
          }

          // Only what Claude's own permission mode asks about arrives here (auto: its classifier did
          // not allow it; manual/acceptEdits: not a read-only command). In an agent step execution
          // Turn, a command made only of product CLI calls of its allowlist (judgeAgentCliCommand:
          // parsed, never matched as text), that runs in the root of the worktree and redirects only
          // inside it, is approved here by Nevo's allowlist and recorded in the Turn. It fails closed: without a
          // product CLI identity verified for this very decision, the owner decides. Anything else
          // goes to the owner.
          const action = request.questions[0]?.interaction;
          const judgement =
            invocation.permissions &&
            action?.kind === 'permission' &&
            action.action?.operation === 'command'
              ? judgeAgentCliCommand(action.action.command, invocation.permissions.allow)
              : undefined;
          if (
            action?.kind === 'permission' &&
            action.action?.operation === 'command' &&
            judgement?.kind === 'allowlisted' &&
            (invocation.executionContext.kind === 'no-effects'
              ? judgement.paths.cd === undefined &&
                judgement.paths.outputs.length === 0 &&
                judgement.paths.inputs.length === 0
              : // The request names no folder. Claude starts each command in the worktree's root,
                // whatever an earlier one did (`claudeSettings`), so only this `cd` can leave it.
                (judgement.paths.cd === undefined ||
                  (await isWorkspaceRoot(
                    judgement.paths.cd,
                    invocation.executionContext.workspace,
                    'posix',
                  ))) &&
                (await commandPathsInsideWorkspace(
                  judgement.paths,
                  invocation.executionContext.workspace,
                  process.platform,
                )))
          ) {
            const trust: ProductCliTrust = options.productCli
              ? await options.productCli()
              : {
                  trusted: false,
                  reason: 'SpecFlow has no product CLI trust information for this Turn.',
                };
            if (!trust.trusted) {
              // The owner decides; say once per reason why the allowlist is off.
              if (!distrustReported.has(trust.reason)) {
                const key =
                  'auto-approval-off' +
                  (distrustReported.size ? ':' + String(distrustReported.size) : '');
                distrustReported.add(trust.reason);
                await publish({
                  kind: 'work-open',
                  key,
                  workKind: 'commentary',
                  title: 'Product CLI approval off',
                });
                await publish({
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
              const key = 'auto-approval:' + requestId;
              await publish({
                kind: 'work-open',
                key,
                workKind: 'commentary',
                title: 'Product CLI auto-approved',
              });
              await publish({
                kind: 'text',
                key,
                channel: 'commentary',
                text: 'Allowed by the archetype allowlist: ' + action.action.command.slice(0, 500),
                notice: 'info',
              });
              await send(request.respond(0, { kind: 'permission', requestId, decision: 'allow' }));
              continue;
            }
          }

          groups.set(requestId, request);
          for (const [index, question] of request.questions.entries()) {
            pending.set(question.key, { group: request, index, live: true });
            const tool = 'tool' in request ? request.tool : undefined;
            const subject = tool
              ? claudeToolSubject(
                  tool.name,
                  tool.input,
                  invocation.executionContext.kind === 'no-effects'
                    ? undefined
                    : invocation.executionContext.workspace,
                )
              : undefined;
            await publish({
              kind: 'work-open',
              key: question.key,
              workKind: 'interaction',
              // A permission is named by the tool call it is for; the client says its state.
              title: tool
                ? tool.name
                : question.interaction.kind === 'permission'
                  ? 'Permission'
                  : 'Question',
              ...(tool ? { operation: nativeToolOperation(claudeToolOperations, tool.name) } : {}),
              ...(subject ? { subject } : {}),
            });
            await publish({ kind: 'interaction', ...question });
          }

          continue;
        }

        if (frame.type === 'user' && frame.isReplay === true) {
          // Claude took a message from its input: the Turn's request, or an owner message at this
          // very point of the Turn (mid-Turn, or as the start of one more result).
          const uuid = identifier(frame.uuid);
          if (uuid === requestUuid) {
            continue;
          }

          const text = inputs.get(uuid);
          if (text === undefined) {
            if (echoed.has(uuid)) {
              continue;
            }

            throw new ClaudeProtocolError('It echoed a message SpecFlow did not send.');
          }

          inputs.delete(uuid);
          echoed.add(uuid);
          await protocol.flush();
          await publish({ kind: 'owner-message', key: uuid, text });
          continue;
        }

        if (frame.type === 'result' && pending.size) {
          throw new ClaudeProtocolError(
            'It ended the Turn while a question or permission was open.',
          );
        }

        await protocol.accept(line);
        if (protocol.terminal) {
          // An owner message Claude has not taken yet: it takes it after this result and runs on
          // in the same process, so this result is not the Turn's last (a Stop ends it anyway).
          if (inputs.size > 0 && !interruptSent && !signal.aborted) {
            pendingOutcome = undefined;
            await protocol.reopen();
            continue;
          }

          accepting = false;
          break;
        }
      }
    } catch (error) {
      failure = error;
    } finally {
      if (unanswered) {
        // Stopping for it ended the output, which is no reason of its own.
        failure = unanswered.error;
        reading = unanswered.frame;
      }

      closed = true;
      accepting = false;
      clearTimeout(deadline);
      clearTimeout(cancellationDeadline);
      signal.removeEventListener('abort', cancel);
      await artifacts?.close().catch(() => undefined);
      const disposition: Awaited<ReturnType<ClaudeProcess['dispose']>> | undefined = owner
        ? await owner.dispose().catch(() => ({
            process: { state: 'unknown' as const, reason: 'unverified-tree' as const },
            cleanup: [],
          }))
        : undefined;
      const unverified =
        disposition?.process.state === 'unknown' ||
        (failure instanceof ProviderProcessError &&
          failure.cleanup.some((issue) => issue.code === 'PROCESS_NOT_STOPPED'));
      // SpecFlow refused Claude's output and stopped the process itself, and the tree is proven
      // ended: the outcome is known (interrupted, by SpecFlow), not an uncertain one (ADR 0027).
      const refusal =
        !unverified && dispatched && !signal.aborted && !lost && !pendingOutcome
          ? rejection(failure, reading)
          : undefined;
      if (dispatched && !(pendingOutcome && !lost)) {
        const evidence = {
          lastMethod: lastFrame,
          cliVersion: options.cliVersion?.(),
          exit: disposition?.exit,
        };
        const cause = unverified
          ? { by: 'unknown' as const, detail: undefined }
          : signal.aborted
            ? abortedStop(signal.reason, 'Claude')
            : claudeStopCause(failure, reading, disposition);
        stop = turnStop(cause.by, cause.detail, evidence);
      }

      let result: Extract<DriverFact, { kind: 'outcome' }> | undefined;
      if (!unverified && pendingOutcome && !lost) {
        result = pendingOutcome;
      } else if (refusal !== undefined) {
        result = {
          kind: 'outcome',
          outcome: 'interrupted',
          error: { code: 'INTERRUPTED', message: refusal, ...(stop ? { stop } : {}) },
        };
      } else if (!unverified && signal.aborted) {
        result = { kind: 'outcome', ...stoppedOutcome(signal.reason) };
      } else if (!unverified && !dispatched) {
        const error = {
          code: 'PROVIDER_UNAVAILABLE',
          message: 'Claude could not initialize the requested operation.',
        };
        if (internal.signal.aborted) {
          error.code = 'TIMEOUT';
          error.message = timeoutMessage(internal.signal.reason);
        } else if (failure instanceof SessionError) {
          // SessionError is the adapter's sanitized public boundary. Preserve its
          // actionable reason; arbitrary native exceptions remain masked.
          error.code = failure.code;
          error.message = failure.message;
        }

        result = {
          kind: 'outcome',
          outcome: 'failed',
          error,
        };
      }

      // Keep proven outcome/liveness evidence even if later canonical persistence
      // fails. This receipt never authorizes replaying native input.
      const source = unverified
        ? 'unverified'
        : pendingOutcome && !lost
          ? 'native-result'
          : refusal !== undefined
            ? 'host-stopped'
            : !dispatched
              ? 'not-started'
              : signal.aborted
                ? 'forced-stop'
                : 'unverified';
      settlement.resolve({
        process: unverified ? 'unknown' : 'stopped',
        source,
        ...(result ? { result } : {}),
        ...(stop ? { stop } : {}),
      });
      await writes;
      for (const group of [...groups.values()]) {
        await expire(group);
      }

      pending.clear();
      seen.clear();
      answered.clear();
      if (unverified) {
        await publish({ kind: 'lost', message: 'Claude process-tree settlement is unknown.' });
      } else if (result) {
        try {
          if (refusal !== undefined) {
            options.onRejected?.(refusal);
            // What Claude said before SpecFlow stopped it stays, ahead of the reason.
            if (!protocol.terminal) {
              await protocol.flush();
            }
          }
        } finally {
          await outcome(result);
        }
      } else if (!lost) {
        const rejected = rejection(failure, reading);
        if (rejected) {
          options.onRejected?.(rejected);
        }

        await protocol.end(
          failure === undefined
            ? (stop?.detail ?? claudeLoss.outputEnded)
            : failure instanceof ProviderProcessError
              ? claudeLoss.connection
              : rejected,
        );
      }
    }
  })();

  return {
    done,
    settlement: settlement.promise,
    async input(message) {
      if (closed || !accepting || inputs.has(message.messageId)) {
        throw new SessionError('TURN_CONFLICT', 'The Turn takes no more messages.', {
          reason: 'turn-input-closed',
        });
      }

      const frame = claudeUserMessage(message.text, context.nativeSessionId, message.messageId);
      inputs.set(message.messageId, message.text);
      if (!dispatched) {
        early.push(frame);

        return;
      }

      try {
        await send(frame);
      } catch {
        inputs.delete(message.messageId);

        throw new SessionError('TURN_CONFLICT', 'The Turn takes no more messages.', {
          reason: 'turn-input-closed',
        });
      }
    },
    async respond(key: string, response: RespondInteraction) {
      const entry = pending.get(key);
      if (closed || !entry?.live) {
        throw new SessionError('INTERACTION_EXPIRED', 'The native question expired.');
      }

      const frame = entry.group.respond(entry.index, response);
      pending.delete(key);
      if (frame) {
        let delivered = false;
        await send(frame, () => {
          delivered = groups.has(entry.group.requestId);

          return delivered;
        });
        groups.delete(entry.group.requestId);

        return {
          deliveredKeys: delivered ? entry.group.questions.map((question) => question.key) : [],
        };
      }

      return { deliveredKeys: [] };
    },
  };
}
