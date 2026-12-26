import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';
import {
  PROVIDER_LIMIT_REASON,
  type ProviderLimitKind,
  type TurnStop,
} from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../../persistence/protocol';
import {
  artifactTool,
  artifactToolArguments,
  artifactToolInput,
  artifactToolOperations,
  artifactToolOutput,
  artifactToolResultSubject,
  artifactToolSubject,
} from '../../turn-artifacts/tools';
import { firstLine } from '../claude/subjects';
import type { EmitFact } from '../driver';
import { CodexRpcError, rpcObject, type RpcMessage } from './rpc';
import { nativeToolOperation, type NativeToolOperations } from '../tool-operations';
import type { UnknownCodexOutput } from './unknown-output';

/** The Codex ThreadItem types this adapter reads; any other item is ignored and logged by name. */
export const codexItemTypes = [
  'userMessage',
  'agentMessage',
  'reasoning',
  'plan',
  'contextCompaction',
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'webSearch',
  // The agent waits for a while: tracked while it is open, nothing to show.
  'sleep',
] as const;

/** Codex app-server ThreadItem types that open a ToolAction. A fileChange is a patch, so `edit`.
 * An MCP tool call is `other` by owner decision; it is listed so the inventory of action-opening
 * items stays closed. */
export const codexToolOperations: NativeToolOperations = {
  commandExecution: 'command',
  fileChange: 'edit',
  mcpToolCall: 'other',
  // Searches and opened pages alike: which one it is, only the completed item says.
  webSearch: 'web',
};

const codexWorkTitles: Readonly<Record<string, string>> = {
  commandExecution: 'Codex command',
  fileChange: 'Codex file changes',
  mcpToolCall: 'Codex MCP tool call',
  webSearch: 'Codex web search',
};

/**
 * What an item means that is still open when Codex completes the Turn; the Turn stays completed.
 * `interrupted` ends its Work and action so. `warning` tells the owner about a result that may be
 * missing: a file change or an MCP call may have taken effect, and a message was not delivered. A
 * command may stay open (Codex ends a Turn while one still runs, and SpecFlow then stops it), and a
 * web search changes nothing. The other types show nothing until they complete.
 */
const codexOpenItems: Readonly<
  Record<
    (typeof codexItemTypes)[number],
    { readonly interrupted?: true; readonly warning?: string }
  >
> = {
  commandExecution: { interrupted: true },
  webSearch: { interrupted: true },
  fileChange: {
    interrupted: true,
    warning:
      'Codex ended the Turn without reporting the result of a file change. Check the changed files: SpecFlow does not know whether the change was applied.',
  },
  mcpToolCall: {
    interrupted: true,
    warning:
      'Codex ended the Turn without reporting the result of an MCP tool call. SpecFlow does not know whether the call took effect.',
  },
  agentMessage: {
    warning: 'Codex ended the Turn before it finished a message, so that message is missing here.',
  },
  userMessage: {},
  reasoning: {},
  plan: {},
  contextCompaction: {},
  sleep: {},
};

/** The limit a failed Codex Turn's `codexErrorInfo` names, provider-neutral; else none. */
export function codexLimitKind(info: unknown): ProviderLimitKind | undefined {
  return info === 'usageLimitExceeded'
    ? 'usage'
    : info === 'rateLimitExceeded'
      ? 'rate'
      : info === 'sessionBudgetExceeded'
        ? 'budget'
        : undefined;
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) {
    throw new CodexRpcError('protocol');
  }

  return value;
}

function textValue(value: unknown): string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 1024 * 1024) {
    throw new CodexRpcError('protocol');
  }

  return value;
}

/** The native identity of an MCP tool call, bounded before it becomes a title: SpecFlow's own tool
 * by its name, any other as `server/tool`. */
function mcpToolTitle(item: Record<string, unknown>): string {
  for (const name of [item.server, item.tool]) {
    if (typeof name !== 'string' || !name || Buffer.byteLength(name) > 256) {
      throw new CodexRpcError('protocol');
    }
  }

  return artifactTool(item.server, item.tool) ?? String(item.server) + '/' + String(item.tool);
}

/** Native web-search request: the query, else the structured action (open or find in a page).
 * An empty query with no action or an `other` action (how a hosted search starts) is unknown. */
function webSearchInput(item: Record<string, unknown>): string | undefined {
  const query = textValue(item.query);
  if (query) {
    return query;
  }

  if (item.action == null) {
    return undefined;
  }

  const action = rpcObject(item.action);
  if (!['search', 'openPage', 'findInPage', 'other'].includes(String(action.type))) {
    throw new CodexRpcError('protocol');
  }

  return action.type === 'other' ? undefined : textValue(JSON.stringify(action));
}

/** What was searched for, or the address of an opened page, which only its result may name. */
function webSearchSubject(item: Record<string, unknown>): string | undefined {
  const [result] = Array.isArray(item.results) ? (item.results as unknown[]) : [];
  const found = [item.query, address(item.action), address(result)].find(
    (value) => typeof value === 'string' && value,
  );

  return found === undefined ? undefined : firstLine(found as string);
}

function address(value: unknown): unknown {
  return value && typeof value === 'object' && 'url' in value ? value.url : undefined;
}

/** Streaming notifications and the only active item kind each may refer to. */
const codexItemNotifications: Readonly<Record<string, string>> = {
  'item/agentMessage/delta': 'agentMessage',
  'item/reasoning/summaryTextDelta': 'reasoning',
  'item/reasoning/textDelta': 'reasoning',
  'item/commandExecution/outputDelta': 'commandExecution',
  'item/mcpToolCall/progress': 'mcpToolCall',
};

/** Notifications known to carry nothing the conversation shows. `terminalInteraction` is a poll of,
 * or input to, a command that still runs (`write_stdin`); the command's own item has the result. */
const codexMetadataNotifications: ReadonlySet<string> = new Set([
  'thread/status/changed',
  'turn/plan/updated',
  'turn/diff/updated',
  'turn/moderationMetadata',
  'item/reasoning/summaryPartAdded',
  'item/plan/delta',
  'item/commandExecution/terminalInteraction',
]);

/** Whether this adapter reads the notification; any other is ignored, never interpreted. */
export function knownCodexNotification(method: string): boolean {
  return (
    codexMetadataNotifications.has(method) ||
    Object.hasOwn(codexItemNotifications, method) ||
    [
      'turn/started',
      'turn/completed',
      'item/started',
      'item/completed',
      'thread/tokenUsage/updated',
      'error',
    ].includes(method)
  );
}

/** Completed native items are authoritative, not reconstructed delta concatenations.
 * A single bounded pending answer preserves final/commentary separation for older
 * items without phase metadata. Native item identities, never text equality, dedupe.
 */
export function createCodexProtocol(
  emit: EmitFact,
  threadId: string,
  freshContext = false,
  workspace?: string,
  writable = false,
  telemetryContext?: { turnId: string; modelId: string },
  /** Takes the output this adapter does not know. */
  unknown?: UnknownCodexOutput,
) {
  identifier(threadId);
  const active = new Map<string, (typeof codexItemTypes)[number]>();
  const patches = new Map<string, { targets: string[]; hash: string }>();
  const searches = new Map<string, string>();
  const tools = new Map<string, string>();
  const seen = new Map<string, string>();
  let turnId: string | undefined;
  let terminal = false;
  let pending: { id: string; text: string; final: boolean } | undefined;
  let usageOrdinal = 0;
  let lastUsageHash = '';
  let usageBaseline = false;
  // Observation epochs are local to this protocol lifetime. Restart must not
  // claim continuity of compaction state that the native API did not supply.
  let contextEpoch = randomUUID();
  async function text(
    key: string,
    channel: Extract<DriverFact, { kind: 'text' }>['channel'],
    value: string,
    notice?: Extract<DriverFact, { kind: 'text' }>['notice'],
  ) {
    const bytes = Buffer.from(value);
    for (let offset = 0; offset < bytes.length;) {
      let end = Math.min(offset + 16384, bytes.length);
      while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) {
        end--;
      }

      await emit({
        kind: 'text',
        key,
        channel,
        text: bytes.subarray(offset, end).toString('utf8'),
        ...(notice ? { notice } : {}),
      });
      offset = end;
    }
  }

  async function commentary() {
    if (!pending) {
      return;
    }

    await text('commentary:' + pending.id, 'commentary', pending.text);
    pending = undefined;
  }

  function duplicate(key: string, value: unknown): boolean {
    const hash = createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const previous = seen.get(key);
    if (previous !== undefined) {
      if (previous !== hash) {
        throw new CodexRpcError('protocol');
      }

      return true;
    }

    if (seen.size >= 4096) {
      throw new CodexRpcError('capacity');
    }

    seen.set(key, hash);

    return false;
  }

  return {
    get turnId() {
      return turnId;
    },
    get terminal() {
      return terminal;
    },
    patchTargets(id: string) {
      return patches.get(id)?.targets.slice();
    },
    bindTurn(value: unknown) {
      const next = identifier(value);
      if (turnId && turnId !== next) {
        throw new CodexRpcError('protocol');
      }

      turnId = next;
    },
    async accept(message: RpcMessage) {
      if (terminal) {
        return;
      }

      const { method, params } = message;
      const known = knownCodexNotification(method);
      // An unknown notification may name no thread or Turn, but never another one.
      if (params.threadId !== threadId && (known || params.threadId != null)) {
        throw new CodexRpcError('protocol');
      }

      if (!known) {
        if (params.turnId != null && params.turnId !== turnId) {
          throw new CodexRpcError('protocol');
        }

        await unknown?.notification(message);

        return;
      }

      if (method === 'turn/started') {
        const turn = rpcObject(params.turn);
        const next = identifier(turn.id);
        if (turnId && turnId !== next) {
          throw new CodexRpcError('protocol');
        }

        if (turn.status !== 'inProgress') {
          throw new CodexRpcError('protocol');
        }

        turnId = next;
        if (freshContext && !usageBaseline) {
          await emit({
            kind: 'usage',
            sampleId: 'native-baseline',
            baseline: true,
            basis: 'session-cumulative',
            counters: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0 },
          });
          usageBaseline = true;
        }

        return;
      }

      if (params.turnId !== undefined && params.turnId !== turnId) {
        throw new CodexRpcError('protocol');
      }

      if (codexMetadataNotifications.has(method)) {
        return;
      }

      if (!turnId) {
        throw new CodexRpcError('protocol');
      }

      if (method === 'item/started' || method === 'item/completed') {
        const item = rpcObject(params.item);
        const id = identifier(item.id);
        const type = item.type;
        if (typeof type !== 'string' || !type) {
          throw new CodexRpcError('protocol');
        }

        const kind = codexItemTypes.find((known) => known === type);

        // An unknown item is never tracked, so it cannot stay open or complete a known one.
        if (kind === undefined) {
          if (active.has(id)) {
            throw new CodexRpcError('protocol');
          }

          await unknown?.item(type);

          return;
        }

        if (duplicate(method + ':' + id, item)) {
          return;
        }

        if (method === 'item/started') {
          if (active.size >= 128 || active.has(id)) {
            throw new CodexRpcError('capacity');
          }

          active.set(id, kind);
          const workTitle = codexWorkTitles[kind];
          if (workTitle) {
            await emit({
              kind: 'work-open',
              key: 'item:' + id,
              workKind: 'tool',
              title: workTitle,
            });
          }

          if (kind === 'commandExecution') {
            await emit({
              kind: 'action-open',
              key: 'action:' + id,
              parentKey: 'item:' + id,
              title: 'Command',
              operation: nativeToolOperation(codexToolOperations, kind),
            });
            await text('action:' + id, 'tool-input', textValue(item.command));
          }

          if (kind === 'fileChange') {
            if (
              !Array.isArray(item.changes) ||
              !item.changes.length ||
              item.changes.length > 64 ||
              !workspace
            ) {
              throw new CodexRpcError('protocol');
            }

            const targets: string[] = [];
            for (const raw of item.changes) {
              const change = rpcObject(raw),
                kind = rpcObject(change.kind);
              if (!['add', 'delete', 'update'].includes(String(kind.type))) {
                throw new CodexRpcError('protocol');
              }

              textValue(change.diff);
              for (const path of [
                change.path,
                ...(kind.move_path != null ? [kind.move_path] : []),
              ]) {
                if (typeof path !== 'string' || !path || Buffer.byteLength(path) > 4096) {
                  throw new CodexRpcError('protocol');
                }

                const target = resolve(workspace, path),
                  offset = relative(workspace, target);
                if (
                  offset === '..' ||
                  offset.startsWith('..\\') ||
                  offset.startsWith('../') ||
                  isAbsolute(offset)
                ) {
                  throw new CodexRpcError('protocol');
                }

                targets.push(target);
              }
            }

            patches.set(id, {
              targets,
              hash: createHash('sha256').update(JSON.stringify(item.changes)).digest('hex'),
            });
            await emit({
              kind: 'action-open',
              key: 'action:' + id,
              parentKey: 'item:' + id,
              title: 'Apply patch',
              operation: nativeToolOperation(codexToolOperations, kind),
            });
            await text('action:' + id, 'tool-input', textValue(JSON.stringify(item.changes)));
          }

          if (kind === 'mcpToolCall') {
            if (item.status !== 'inProgress' || !Object.hasOwn(item, 'arguments')) {
              throw new CodexRpcError('protocol');
            }

            const title = mcpToolTitle(item);
            tools.set(id, title);
            const artifact = artifactTool(item.server, item.tool);
            const input = artifact && artifactToolArguments(item.arguments);
            const subject = input && artifactToolSubject(input);
            await emit({
              kind: 'action-open',
              key: 'action:' + id,
              parentKey: 'item:' + id,
              title,
              operation: artifact
                ? artifactToolOperations[artifact]
                : nativeToolOperation(codexToolOperations, kind),
              ...(subject ? { subject } : {}),
            });
            await text(
              'action:' + id,
              'tool-input',
              textValue(input ? artifactToolInput(input) : JSON.stringify(item.arguments)),
            );
          }

          if (kind === 'webSearch') {
            // A hosted search starts with an empty query; the request is known on completion.
            const input = webSearchInput(item);
            await emit({
              kind: 'action-open',
              key: 'action:' + id,
              parentKey: 'item:' + id,
              title: 'Web search',
              operation: nativeToolOperation(codexToolOperations, kind),
            });
            if (input !== undefined) {
              searches.set(id, input);
              await text('action:' + id, 'tool-input', input);
            }
          }

          return;
        }

        if (active.get(id) !== kind) {
          throw new CodexRpcError('protocol');
        }

        active.delete(id);
        if (kind === 'contextCompaction') {
          contextEpoch = randomUUID();
          // The thread was compacted: the brief sections SpecFlow delivered are no longer in it
          // verbatim, so the next Turn gets the full brief.
          await emit({ kind: 'context-compacted' });
        }

        if (kind === 'agentMessage') {
          const value = textValue(item.text);
          if (
            item.phase !== undefined &&
            item.phase !== null &&
            (typeof item.phase !== 'string' ||
              !['commentary', 'partial_answer', 'final_answer'].includes(item.phase))
          ) {
            throw new CodexRpcError('protocol');
          }

          if (item.phase === 'commentary') {
            await text('commentary:' + id, 'commentary', value);

            return;
          }

          if (pending?.final && item.phase !== 'final_answer') {
            throw new CodexRpcError('protocol');
          }

          if (pending?.final) {
            if (Buffer.byteLength(pending.text) + Buffer.byteLength(value) > 1024 * 1024) {
              throw new CodexRpcError('capacity');
            }

            pending.text += value;
          } else {
            await commentary();
            pending = { id, text: value, final: item.phase === 'final_answer' };
          }
        } else if (kind === 'reasoning') {
          const summary = item.summary ?? [],
            content = item.content ?? [];
          if (
            !Array.isArray(summary) ||
            summary.length > 128 ||
            !Array.isArray(content) ||
            content.length > 128
          ) {
            throw new CodexRpcError('protocol');
          }

          const reasoning = summary.map(textValue).concat(content.map(textValue)).join('\n');
          if (Buffer.byteLength(reasoning) > 1024 * 1024) {
            throw new CodexRpcError('capacity');
          }

          if (reasoning.trim().length > 0) {
            await emit({
              kind: 'work-open',
              key: 'item:' + id,
              workKind: 'reasoning',
              title: 'Codex reasoning',
            });
            await text('item:' + id, 'reasoning', reasoning);
            await emit({ kind: 'work-update', key: 'item:' + id, state: 'completed' });
          }
        } else if (kind === 'commandExecution') {
          if (!['completed', 'failed', 'declined'].includes(String(item.status))) {
            throw new CodexRpcError('protocol');
          }

          if (item.aggregatedOutput != null) {
            await text('action:' + id, 'tool-output', textValue(item.aggregatedOutput));
          }

          const state = item.status === 'completed' && item.exitCode === 0 ? 'completed' : 'failed';
          await emit({ kind: 'action-update', key: 'action:' + id, state });
          await emit({ kind: 'work-update', key: 'item:' + id, state });
        } else if (kind === 'fileChange') {
          if (
            !['completed', 'failed', 'declined'].includes(String(item.status)) ||
            !Array.isArray(item.changes) ||
            item.changes.length > 64
          ) {
            throw new CodexRpcError('protocol');
          }

          if (item.status === 'completed' && !writable) {
            throw new CodexRpcError('protocol');
          }

          if (
            patches.get(id)?.hash !==
            createHash('sha256').update(JSON.stringify(item.changes)).digest('hex')
          ) {
            throw new CodexRpcError('protocol');
          }

          patches.delete(id);
          await text('action:' + id, 'tool-output', textValue(JSON.stringify(item.changes)));
          const state = item.status === 'completed' ? 'completed' : 'failed';
          await emit({ kind: 'action-update', key: 'action:' + id, state });
          await emit({ kind: 'work-update', key: 'item:' + id, state });
        } else if (kind === 'mcpToolCall') {
          if (!['completed', 'failed'].includes(String(item.status))) {
            throw new CodexRpcError('protocol');
          }

          const title = tools.get(id);
          tools.delete(id);
          if (!Object.hasOwn(item, 'arguments') || mcpToolTitle(item) !== title) {
            throw new CodexRpcError('protocol');
          }

          let subject: string | undefined;
          if (item.error != null) {
            await text('action:' + id, 'tool-output', textValue(rpcObject(item.error).message));
          } else if (item.result != null) {
            const result = rpcObject(item.result);
            if (!Array.isArray(result.content)) {
              throw new CodexRpcError('protocol');
            }

            const artifact = artifactTool(item.server, item.tool);
            const output = artifact
              ? artifactToolOutput(artifact, result.content)
              : JSON.stringify({
                  content: result.content,
                  structuredContent: result.structuredContent ?? null,
                });
            subject = artifact && artifactToolResultSubject(output);
            await text('action:' + id, 'tool-output', textValue(output));
          }

          // A tool result the server flags as an error arrives as status `failed` with a result.
          const state = item.status === 'completed' ? 'completed' : 'failed';
          await emit({
            kind: 'action-update',
            key: 'action:' + id,
            state,
            ...(subject ? { subject } : {}),
          });
          await emit({ kind: 'work-update', key: 'item:' + id, state });
        } else if (kind === 'webSearch') {
          const input = webSearchInput(item);
          const started = searches.get(id);
          searches.delete(id);
          if (started !== undefined && input !== started) {
            throw new CodexRpcError('protocol');
          }

          if (started === undefined && input !== undefined) {
            await text('action:' + id, 'tool-input', input);
          }

          if (item.results != null) {
            if (!Array.isArray(item.results)) {
              throw new CodexRpcError('protocol');
            }

            await text('action:' + id, 'tool-output', textValue(JSON.stringify(item.results)));
          }

          // A native web search carries no status; its completion is the only success signal.
          // A search still open when the Turn ends is settled with the Turn's terminal state.
          const subject = webSearchSubject(item);
          await emit({
            kind: 'action-update',
            key: 'action:' + id,
            state: 'completed',
            ...(subject ? { subject } : {}),
          });
          await emit({ kind: 'work-update', key: 'item:' + id, state: 'completed' });
        } else if (kind === 'plan') {
          await text('plan:' + id, 'commentary', textValue(item.text));
        }

        return;
      }

      if (Object.hasOwn(codexItemNotifications, method)) {
        const id = identifier(params.itemId);
        const open = active.get(id);
        if (open !== undefined && open !== codexItemNotifications[method]) {
          throw new CodexRpcError('protocol');
        }

        // A late delta of a finished item changes nothing: the completed item is the
        // authoritative result. Do not append a delta and then the native completed text a second time. MCP progress
        // is a transient status message, never part of the authoritative result.
        textValue(method === 'item/mcpToolCall/progress' ? params.message : params.delta);
        if (open === undefined && !seen.has('item/completed:' + id)) {
          await unknown?.orphan(method);
        }

        return;
      }

      if (method === 'thread/tokenUsage/updated') {
        const nativeUsage = rpcObject(params.tokenUsage);
        const counters = rpcObject(nativeUsage.total);
        const output: Extract<DriverFact, { kind: 'usage' }>['counters'] = {};
        for (const [key, source] of [
          ['inputTokens', 'inputTokens'],
          ['outputTokens', 'outputTokens'],
          ['reasoningTokens', 'reasoningOutputTokens'],
        ] as const) {
          const value = counters[source];
          if (value !== undefined) {
            if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
              throw new CodexRpcError('protocol');
            }

            output[key] = value;
          }
        }

        const cached = counters.cachedInputTokens;
        if (cached !== undefined) {
          if (typeof cached !== 'number' || !Number.isSafeInteger(cached) || cached < 0) {
            throw new CodexRpcError('protocol');
          }

          output.cachedTokens = cached;
        }

        const hash = JSON.stringify(output);
        if (lastUsageHash !== hash) {
          await emit({
            kind: 'usage',
            sampleId: 'native-total:' + ++usageOrdinal,
            basis: 'session-cumulative',
            counters: output,
          });
          lastUsageHash = hash;
        }

        // Native TokenUsage::tokens_in_context_window uses last.totalTokens;
        // cumulative total is lifetime consumption and must not become occupancy.
        const last = nativeUsage.last == null ? undefined : rpcObject(nativeUsage.last);
        const occupied = last?.totalTokens;
        const capacity = nativeUsage.modelContextWindow;
        for (const count of [occupied, capacity]) {
          if (
            count != null &&
            (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
          ) {
            throw new CodexRpcError('protocol');
          }
        }

        if (occupied != null || capacity != null) {
          await emit({
            kind: 'measurement',
            metric: 'context',
            sampleId: 'native-context:' + ++usageOrdinal,
            value: {
              contextGeneration: createHash('sha256')
                .update(JSON.stringify([threadId, telemetryContext?.modelId, contextEpoch]))
                .digest('hex'),
              ...(telemetryContext ?? {}),
              ...(occupied != null
                ? {
                    occupiedTokens: occupied as number,
                    ...(capacity != null ? { capacityTokens: capacity as number } : {}),
                  }
                : { capacityTokens: capacity as number }),
            },
          });
        }

        return;
      }

      if (method === 'error') {
        if (params.willRetry !== true) {
          await emit({
            kind: 'progress',
            activity: 'waiting',
            label: 'Codex reported an operation error.',
          });
        }

        return;
      }

      const turn = rpcObject(params.turn);
      if (
        turn.id !== turnId ||
        !['completed', 'failed', 'interrupted'].includes(String(turn.status))
      ) {
        throw new CodexRpcError('protocol');
      }

      if (turn.status === 'completed') {
        for (const [id, kind] of active) {
          const { interrupted, warning } = codexOpenItems[kind];
          if (interrupted) {
            await emit({ kind: 'action-update', key: 'action:' + id, state: 'interrupted' });
            await emit({ kind: 'work-update', key: 'item:' + id, state: 'interrupted' });
          }

          if (warning) {
            await text('open-item:' + id, 'commentary', warning, 'warning');
          }
        }

        if (pending) {
          await text('answer', 'answer', pending.text);
        }

        await emit({ kind: 'outcome', outcome: 'completed' });
      } else {
        await commentary();
        const error = turn.error == null ? {} : rpcObject(turn.error);
        const info = error.codexErrorInfo;
        const auth = info === 'unauthorized';
        const limit = codexLimitKind(info);
        await emit(
          turn.status === 'interrupted'
            ? { kind: 'outcome', outcome: 'interrupted' }
            : {
                kind: 'outcome',
                outcome: 'failed',
                error: auth
                  ? { code: 'PROVIDER_AUTH_REQUIRED', message: 'Codex authentication is required.' }
                  : limit
                    ? {
                        code: 'PROVIDER_FAILED',
                        message: 'Codex quota or rate limit prevented the operation.',
                        reason: PROVIDER_LIMIT_REASON,
                        limit: { kind: limit },
                      }
                    : {
                        code: 'PROVIDER_FAILED',
                        message: 'Codex reported an unsuccessful operation.',
                      },
              },
        );
      }

      pending = undefined;
      active.clear();
      patches.clear();
      searches.clear();
      tools.clear();
      seen.clear();
      terminal = true;
    },
    /** Publishes the agent's last held message as commentary, before a stop without an outcome. */
    flush: commentary,
    async end(stop?: TurnStop) {
      if (terminal) {
        return;
      }

      try {
        await commentary();
      } finally {
        // Why the operation ended is recorded even when what Codex said last cannot be stored.
        await emit({
          kind: 'lost',
          message: 'Codex ended without an authoritative Turn outcome.',
          ...(stop ? { stop } : {}),
        });
      }

      active.clear();
      patches.clear();
      searches.clear();
      tools.clear();
      seen.clear();
      terminal = true;
    },
  };
}
