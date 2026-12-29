import { createHash } from 'node:crypto';
import {
  PROVIDER_LIMIT_REASON,
  type ProviderLimit,
  type TelemetryLimitWindow,
} from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../../persistence/protocol';
import type { EmitFact } from '../driver';
import {
  artifactToolInput,
  artifactToolOperations,
  artifactToolOutput,
  artifactToolResultSubject,
  artifactToolSubject,
} from '../../turn-artifacts/tools';
import { claudeArtifactTool, claudeReadTools } from './modes';
import { nativeDecimal } from '../decimal';
import { nativeToolOperation, type NativeToolOperations } from '../tool-operations';
import { claudeToolOutput } from './tool-results';
import { claudeToolError, claudeToolFailureReason, claudeToolSubject, firstLine } from './subjects';

/** Claude Code's own tool names. Glob finds files by pattern and Grep searches file contents. */
export const claudeToolOperations: NativeToolOperations = {
  Read: 'read',
  Glob: 'search',
  Grep: 'search',
  Edit: 'edit',
  Write: 'write',
  Bash: 'command',
  WebSearch: 'web',
  WebFetch: 'web',
};

type ObjectValue = Record<string, unknown>;
/** A tool call is named by its tool, without the native prefix of an artifact tool. */
const toolTitle = (name: string) => claudeArtifactTool(name) ?? name;
/** A native value safe to name in a reason: a short identifier, never free native prose. */
export const shown = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z0-9_.:@/-]{1,64}$/.test(value) ? value : 'an unknown value';

/** The frame a line carried, by its identifiers only: `type` or `type/subtype`. */
export function claudeFrameName(frame: Record<string, unknown>): string {
  return shown(frame.type) + (frame.subtype === undefined ? '' : '/' + shown(frame.subtype));
}

/**
 * The opaque identity of a Claude limit (`five_hour`, `seven_day`, …), shared by the native
 * `rate_limit_event` and the read-only usage read so both update the same account window.
 */
export function claudeLimitWindowId(windowType: string): string {
  return createHash('sha256')
    .update('claude:' + windowType)
    .digest('hex');
}

/**
 * Whether the account's windows show that the limit `limitId` (Claude's `rateLimitType`) no longer
 * stops agents: that same window is read and has room. The other windows say nothing about it, used
 * up or not, so nothing is known (`undefined`) of a limit the reading does not carry (a model's
 * weekly limit, `overage`): it stays.
 */
export function claudeLimitHasRoom(
  limitId: string,
  windows: readonly TelemetryLimitWindow[],
): boolean | undefined {
  const windowId = claudeLimitWindowId(limitId);
  const used = windows.find(
    (window) => window.windowId === windowId && window.unit === 'percent',
  )?.used;

  return used === undefined ? undefined : Number(used) < 100;
}

/**
 * The limit a `rejected` `rate_limit_event` names, provider-neutral: Claude's plan windows
 * (`five_hour`, `seven_day…`) are usage limits, `overage` a spending budget, any other type a limit
 * Claude did not classify. `resetsAt` (Unix seconds) only when it is a valid time.
 */
export function claudeRejectedLimit(info: ObjectValue): ProviderLimit {
  const type = typeof info.rateLimitType === 'string' ? info.rateLimitType : '';
  const kind =
    type === 'five_hour' || type.startsWith('seven_day')
      ? 'usage'
      : type === 'overage'
        ? 'budget'
        : 'unspecified';
  const resetsAt = info.resetsAt;

  return typeof resetsAt === 'number' &&
    Number.isSafeInteger(resetsAt) &&
    resetsAt >= 0 &&
    resetsAt <= 253402300799
    ? { kind, resetsAt: new Date(resetsAt * 1000).toISOString() }
    : { kind };
}

/** Claude's own answer to a call of a tool it does not have (recorded, see its test). */
function isMissingToolError(output: string, name: string): boolean {
  const refusal = `<tool_use_error>Error: No such tool available: ${name}`;

  return output.startsWith(refusal) && !/^[\w-]/u.test(output.slice(refusal.length));
}

export class ClaudeProtocolError extends Error {
  /**
   * What was refused, as a sentence naming only identifiers (frame type, subtype, field, tool),
   * never native prose. Absent: the operation names the frame it was reading instead.
   */
  readonly detail: string | undefined;
  constructor(detail?: string) {
    super('Claude output violates the supported protocol.');
    this.name = 'ClaudeProtocolError';
    this.detail = detail;
  }
}
export function object(value: unknown): ObjectValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ClaudeProtocolError();
  }

  return value as ObjectValue;
}

export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) {
    throw new ClaudeProtocolError();
  }

  return value;
}

function string(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ClaudeProtocolError();
  }

  return value;
}

function monetaryAmount(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ClaudeProtocolError();
  }

  const amount = nativeDecimal(value);

  if (!/^(0|[1-9][0-9]{0,15})(\.[0-9]{1,12})?$/.test(amount)) {
    throw new ClaudeProtocolError();
  }

  return amount;
}

function blocks(message: unknown): ObjectValue[] {
  const content = object(message).content;
  if (!Array.isArray(content) || content.length > 256) {
    throw new ClaudeProtocolError();
  }

  return content.map(object);
}

/** The frame types SpecFlow reads (it acts on them, or validates and ignores them). */
const KNOWN_FRAME_TYPES: ReadonlySet<string> = new Set([
  'system',
  'assistant',
  'user',
  'result',
  'rate_limit_event',
  'tool_progress',
  'control_request',
  'control_response',
  'control_cancel_request',
]);
/** Claude started work that outlives the Turn's own calls: refused, never ignored. */
const BACKGROUND_TASK_SUBTYPES = ['task_started', 'task_progress', 'task_notification'] as const;
/** The `system` subtypes SpecFlow reads. */
const KNOWN_SYSTEM_SUBTYPES: ReadonlySet<string> = new Set([
  'init',
  'status',
  'compact_boundary',
  'api_retry',
  'session_state_changed',
  // Claude's own one-line summary of the finished Turn (2.1.312); it carries no effect.
  'post_turn_summary',
  'permission_denied',
  'task_summary',
  'permission_check_status',
  'thinking_tokens',
  // Background work SpecFlow does not support (it turns background tasks off): known and refused.
  ...BACKGROUND_TASK_SUBTYPES,
]);
/**
 * Frames known to carry nothing SpecFlow acts on (Claude's own bookkeeping), ignored without a
 * warning: `command_lifecycle` (seen 2026-12-01 with Claude 2.1.312, before `system/init`).
 */
const HARMLESS_FRAME_TYPES: ReadonlySet<string> = new Set(['command_lifecycle']);
/**
 * `system` subtypes known to carry nothing SpecFlow acts on (Claude's own VCS/publishing
 * bookkeeping), ignored without a warning: `vcs_state_changed` and `code_change_published`
 * (seen 2026-12-09 with Claude 2.1.337 during Git operations), and `ui_invalidate`, a redraw hint
 * for Claude's own interface (seen 2026-12-23 with 2.1.355 before the answer to `initialize`).
 */
const HARMLESS_SYSTEM_SUBTYPES: ReadonlySet<string> = new Set([
  'vcs_state_changed',
  'code_change_published',
  'ui_invalidate',
]);

/**
 * What SpecFlow does with a frame it does not act on (ADR 0026, owner 2026-12-01): a frame type or
 * `system` subtype it does not know never ends the Turn. It is ignored, never interpreted, so it
 * cannot cause an effect; the Turn says once per kind that it was ignored and the Runtime logs it.
 * `harmless`: a known frame of Claude's own bookkeeping, ignored silently. Undefined: a frame
 * SpecFlow reads, validated strictly as before (a malformed one still ends the Turn).
 */
export function ignoredClaudeFrame(
  frame: Record<string, unknown>,
): { readonly kind: string; readonly harmless: boolean } | undefined {
  if (typeof frame.type !== 'string') {
    return undefined;
  }

  if (HARMLESS_FRAME_TYPES.has(frame.type)) {
    return { kind: frame.type, harmless: true };
  }

  if (!KNOWN_FRAME_TYPES.has(frame.type)) {
    return { kind: boundedKind(frame.type), harmless: false };
  }

  if (frame.type === 'system' && HARMLESS_SYSTEM_SUBTYPES.has(String(frame.subtype))) {
    return { kind: `system/${String(frame.subtype)}`, harmless: true };
  }

  if (frame.type === 'system' && !KNOWN_SYSTEM_SUBTYPES.has(String(frame.subtype))) {
    return {
      kind: `system/${typeof frame.subtype === 'string' ? boundedKind(frame.subtype) : 'without a subtype'}`,
      harmless: false,
    };
  }

  return undefined;
}

/**
 * Reads the answers to the control requests of a process without a Turn (the probe, the usage
 * read), one line at a time. Claude may write other frames before an answer: they are skipped, an
 * unknown one is logged once by its kind. Malformed output and an answer to any request but the
 * one being waited for are refused.
 */
export function claudeAnswers(onIgnored?: (kind: string) => void) {
  const seen = new Set<string>();

  /** The answer to `requestId` (success or error); undefined when the line is another frame. */
  return (line: string, requestId: string): ObjectValue | undefined => {
    const frame = object(JSON.parse(line));
    if (string(frame.type) !== 'control_response') {
      const ignored = ignoredClaudeFrame(frame);
      if (ignored && !ignored.harmless && !seen.has(ignored.kind)) {
        seen.add(ignored.kind);
        onIgnored?.(ignored.kind);
      }

      return undefined;
    }

    const response = object(frame.response);
    if (response.request_id !== requestId) {
      throw new ClaudeProtocolError('It answered a control request SpecFlow did not send.');
    }

    return response;
  };
}

/** A frame type or subtype as it is shown: only a short identifier, never content. */
const boundedKind = (value: string): string =>
  /^[A-Za-z0-9_.:-]{1,64}$/u.test(value) ? value : 'an unreadable name';

/** Full-message stream-json mode: partial stream events are deliberately not requested.
 * Only a structured result establishes success. A bounded pending text message avoids
 * publishing the final assistant response twice (assistant + result).
 */
export function createClaudeProtocol(
  emit: EmitFact,
  expectedSessionId: string,
  allowedTools: readonly string[] = claudeReadTools,
  freshContext = false,
  /** The Turn's workspace: subjects and reasons name paths relative to it. */
  workspace?: string,
  /** The Runtime log: a frame SpecFlow does not know was ignored (once per kind and Turn). */
  onIgnored?: (kind: string) => void,
  /** Workstation-local exact passive frame kinds explicitly ignored without warning. */
  ignoredUnknownFrames?: ReadonlySet<string>,
) {
  identifier(expectedSessionId);
  /** The kinds of unknown frames this Turn ignored (each said once). */
  const ignored = new Set<string>();
  const seen = new Map<string, string>();
  /**
   * `refused`: a tool this Turn does not have, whose call Claude itself must refuse. `denied`: Claude
   * reported that refusal of the call (`permission_denied`).
   */
  const tools = new Map<
    string,
    { parent: string; key: string; name: string; refused: boolean; denied?: true }
  >();
  const groups = new Map<string, { remaining: number; failed: boolean }>();
  let correlated = false;
  let terminal = false;
  /**
   * How many results this Turn reopened after (`reopen`): an owner message Claude took after its
   * result runs on in the same process, as one more result of the same Turn.
   */
  let round = 0;
  /**
   * This Turn's usage so far: every result of a reopened Turn reports only its own part. A
   * counter one result omitted is unknown for the Turn (missing is not zero): it is dropped.
   */
  const turnUsage: Extract<DriverFact, { kind: 'usage' }>['counters'] = {};
  /** Results of this Turn so far, with or without usage. */
  let usageResults = 0;
  const suffix = () => (round === 0 ? '' : ':' + String(round + 1));
  let busy = false;
  let ordinal = 0;
  let limitOrdinal = 0;
  /**
   * The limit Claude reported this Turn's requests refused (`rate_limit_event` with status
   * `rejected`): its kind and, when Claude said it, when it resets. Read only to explain a result
   * that failed for a limit; never written to the account's limits.
   */
  let rejectedLimit: ProviderLimit | undefined;
  /** Claude's own name of that limit (`rateLimitType`), kept to judge later readings of it. */
  let rejectedLimitId: string | undefined;
  /** Claude's assistant frame reported the structured error `rate_limit` in this Turn. */
  let rateLimitError = false;
  /** Claude's assistant frame reported the structured error `authentication_failed`. */
  let authenticationError = false;
  let pending: { key: string; text: string; messageId: string } | undefined;
  async function text(
    key: string,
    channel: Extract<DriverFact, { kind: 'text' }>['channel'],
    value: string,
    notice?: Extract<DriverFact, { kind: 'text' }>['notice'],
  ) {
    const bytes = Buffer.from(value);
    for (let start = 0; start < bytes.length;) {
      let end = Math.min(start + 16384, bytes.length);
      while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) {
        end--;
      }

      await emit({
        kind: 'text',
        key,
        channel,
        text: bytes.subarray(start, end).toString('utf8'),
        ...(notice ? { notice } : {}),
      });
      start = end;
    }
  }

  async function flushCommentary() {
    if (!pending) {
      return;
    }

    // Named by its own first line, so the Work history heads its phase with what the agent said.
    await emit({
      kind: 'work-open',
      key: pending.key,
      workKind: 'commentary',
      title: firstLine(pending.text, 200) ?? 'Commentary',
    });
    await text(pending.key, 'commentary', pending.text);
    await emit({ kind: 'work-update', key: pending.key, state: 'completed' });
    pending = undefined;
  }

  async function correlate(frame: ObjectValue) {
    if (frame.session_id === undefined) {
      return;
    }

    if (identifier(frame.session_id) !== expectedSessionId) {
      throw new ClaudeProtocolError();
    }

    if (!correlated) {
      await emit({ kind: 'correlation', providerSessionId: expectedSessionId });
      correlated = true;
    }
  }

  async function consume(frame: ObjectValue) {
    await correlate(frame);
    if (frame.type === 'system') {
      if (frame.subtype === 'permission_denied') {
        // Claude refused one open call of this Turn itself (for example a file tool outside the
        // working directory under --restricted); that call's error tool_result follows.
        const open = tools.get(identifier(frame.tool_use_id));
        if (open?.name !== identifier(frame.tool_name)) {
          throw new ClaudeProtocolError();
        }

        open.denied = true;

        return;
      }

      if (frame.subtype === 'init') {
        // The version Claude resolved the requested model or alias to for this Turn.
        const { model } = frame;
        if (typeof model === 'string' && model !== '' && model.length <= 200) {
          await emit({ kind: 'model', model });
        }
      }

      if (frame.subtype === 'task_summary') {
        // Claude's own one-line summary of what the running Turn does (2.1.312; null once it ends).
        // Progress only, it carries no effect.
        if (
          frame.detail !== null &&
          (typeof frame.detail !== 'string' || Buffer.byteLength(frame.detail) > 4096)
        ) {
          throw new ClaudeProtocolError(
            'Its task_summary frame has a detail that is not a short text.',
          );
        }

        return;
      }

      if (frame.subtype === 'permission_check_status') {
        // Claude's own permission check of one open call of this Turn took longer than 4 s
        // (2.1.312, auto mode's classifier): progress only. Its decision follows as that call's
        // result, or as a permission request to the host. A subagent's call is never one of ours.
        if (
          frame.agent_id !== undefined ||
          !['checking', 'done'].includes(String(frame.status)) ||
          !tools.has(identifier(frame.tool_use_id))
        ) {
          throw new ClaudeProtocolError(
            'Its permission_check_status frame is not for an open tool call of this Turn.',
          );
        }

        return;
      }

      if ((BACKGROUND_TASK_SUBTYPES as readonly string[]).includes(string(frame.subtype))) {
        throw new ClaudeProtocolError(
          `It started background work (${shown(frame.subtype)}), which SpecFlow does not support.`,
        );
      }

      if (frame.subtype === 'compact_boundary') {
        // Claude compacted the conversation (automatically or by /compact): the brief sections
        // SpecFlow delivered are no longer in it verbatim, so the next Turn gets the full brief.
        await emit({ kind: 'context-compacted' });

        return;
      }

      // The other known subtypes (init, status, api_retry, session_state_changed,
      // post_turn_summary) carry nothing more to publish; an unknown one never reaches here.

      return;
    }

    if (frame.type === 'rate_limit_event') {
      // The official SDK parser reads rate_limit_info (snake case), with
      // utilization as a consumed fraction and resetsAt as Unix seconds.
      // Status alone supplies neither a numeric amount nor a known window.
      if (frame.rate_limit_info === undefined) {
        return;
      }

      const info = object(frame.rate_limit_info);
      if (info.status === 'rejected') {
        rejectedLimit = claudeRejectedLimit(info);
        rejectedLimitId =
          typeof info.rateLimitType === 'string' && /^[a-z0-9_]{1,64}$/.test(info.rateLimitType)
            ? info.rateLimitType
            : undefined;
      }

      const windowSeconds =
        info.rateLimitType === 'five_hour'
          ? 18000
          : info.rateLimitType === 'seven_day'
            ? 604800
            : undefined;
      if (
        !windowSeconds ||
        !['allowed', 'allowed_warning', 'rejected'].includes(String(info.status)) ||
        typeof info.utilization !== 'number' ||
        !Number.isFinite(info.utilization) ||
        info.utilization < 0 ||
        info.utilization > 1
      ) {
        return;
      }

      let fraction: string;
      try {
        fraction = monetaryAmount(info.utilization);
      } catch {
        return;
      }

      const [whole, decimals = ''] = fraction.split('.');
      const tail = decimals.slice(2).replace(/0+$/, '');
      const used =
        String(Number(whole) * 100 + Number(decimals.slice(0, 2).padEnd(2, '0'))) +
        (tail ? '.' + tail : '');
      let resetsAt: string | undefined;
      if (info.resetsAt !== undefined) {
        if (
          typeof info.resetsAt !== 'number' ||
          !Number.isSafeInteger(info.resetsAt) ||
          info.resetsAt < 0 ||
          info.resetsAt > 253402300799
        ) {
          return;
        }

        resetsAt = new Date(info.resetsAt * 1000).toISOString();
      }

      await emit({
        kind: 'measurement',
        metric: 'limits',
        sampleId: 'claude-rate-limit:' + ++limitOrdinal,
        windowUpdate: true,
        value: {
          windows: [
            {
              windowId: claudeLimitWindowId(windowSeconds === 18000 ? 'five_hour' : 'seven_day'),
              scope: 'account',
              unit: 'percent',
              used,
              windowSeconds,
              ...(resetsAt ? { resetsAt } : {}),
            },
          ],
        },
      });

      return;
    }

    if (frame.type === 'assistant') {
      // SDK error assistant prose can include private diagnostics. A structured result
      // below owns its public failure classification, never the arbitrary error text.
      if (frame.error !== undefined) {
        // Only the structured error kind is read, never the text.
        if (frame.error === 'rate_limit') {
          rateLimitError = true;
        } else if (frame.error === 'authentication_failed') {
          authenticationError = true;
        }

        return;
      }

      const message = object(frame.message);
      const messageId = identifier(message.id);
      const id = identifier(frame.uuid);
      if (frame.parent_tool_use_id !== undefined && frame.parent_tool_use_id !== null) {
        throw new ClaudeProtocolError(
          'It sent a subagent message, which this profile does not allow.',
        );
      }

      if (pending && pending.messageId !== messageId) {
        await flushCommentary();
      }

      const content = blocks(message);
      const toolBlocks = content.filter((block) => block.type === 'tool_use');
      if (tools.size + toolBlocks.length > 128) {
        throw new ClaudeProtocolError();
      }

      let prose = '';
      let reasoning = '';
      for (const block of content) {
        if (block.type === 'text') {
          prose += string(block.text);
        } else if (block.type === 'thinking') {
          reasoning += string(block.thinking);
        } else if (block.type !== 'tool_use' && block.type !== 'redacted_thinking') {
          throw new ClaudeProtocolError(
            `Its assistant message has a content block of type ${shown(block.type)}, which SpecFlow does not know.`,
          );
        }
      }

      const sequence = ++ordinal;
      if (reasoning) {
        const key = 'reasoning:' + sequence;
        await emit({ kind: 'work-open', key, workKind: 'reasoning', title: 'Claude reasoning' });
        await text(key, 'reasoning', reasoning);
        await emit({ kind: 'work-update', key, state: 'completed' });
      }

      if (prose) {
        if (Buffer.byteLength(pending?.text ?? '') + Buffer.byteLength(prose) > 1024 * 1024) {
          throw new ClaudeProtocolError();
        }

        pending = {
          key: pending?.key ?? 'commentary:' + sequence,
          text: (pending?.text ?? '') + prose,
          messageId,
        };
      }

      if (toolBlocks.length) {
        await flushCommentary();
        const parent = 'tools:' + id;
        if (groups.has(parent)) {
          throw new ClaudeProtocolError();
        }

        groups.set(parent, { remaining: toolBlocks.length, failed: false });
        // Named by its first tool (its subject follows from that ToolAction).
        await emit({
          kind: 'work-open',
          key: parent,
          workKind: 'tool',
          title: toolTitle(identifier(toolBlocks[0]!.name)),
        });
        for (const block of toolBlocks) {
          const toolId = identifier(block.id);
          const key = 'tool:' + toolId;
          const name = identifier(block.name);
          // Claude has only the Turn's own tools (`--tools`, checked in system/init) and refuses a
          // call to any other itself. The agent reads the refusal and works on; the call is shown as
          // failed. Only the refusal itself proves that the tool did not run (see its result below).
          const refused = !allowedTools.includes(name);
          const input = object(block.input);
          if (
            !refused &&
            name === 'Bash' &&
            (input.run_in_background === true || input.dangerouslyDisableSandbox === true)
          ) {
            throw new ClaudeProtocolError(
              'It ran a Bash command in the background or outside the sandbox, which this profile does not allow.',
            );
          }

          if (tools.has(toolId)) {
            throw new ClaudeProtocolError('It opened the same tool call twice.');
          }

          tools.set(toolId, { parent, key, name, refused });
          const artifactTool = claudeArtifactTool(name);
          const subject = artifactTool
            ? artifactToolSubject(input)
            : claudeToolSubject(name, input, workspace);
          await emit({
            kind: 'action-open',
            key,
            parentKey: parent,
            title: toolTitle(name),
            operation: artifactTool
              ? artifactToolOperations[artifactTool]
              : nativeToolOperation(claudeToolOperations, name),
            ...(subject ? { subject } : {}),
          });
          await text(
            key,
            'tool-input',
            artifactTool ? artifactToolInput(input) : JSON.stringify(input),
          );
        }
      }

      return;
    }

    if (frame.type === 'user') {
      for (const block of blocks(frame.message)) {
        if (block.type !== 'tool_result') {
          continue;
        }

        const toolId = identifier(block.tool_use_id);
        const tool = tools.get(toolId);
        if (!tool) {
          throw new ClaudeProtocolError('It sent a tool result for a call that is not open.');
        }

        if (block.is_error !== undefined && typeof block.is_error !== 'boolean') {
          throw new ClaudeProtocolError();
        }

        const output = claudeToolOutput(block.content);
        // An error alone proves nothing: a command that ran and failed is an error result too.
        if (
          tool.refused &&
          !(block.is_error === true && (tool.denied || isMissingToolError(output, tool.name)))
        ) {
          throw new ClaudeProtocolError(
            `The tool ${tool.name}, which this Turn does not allow, returned a result that is not Claude's refusal of the call.`,
          );
        }

        const artifactTool = claudeArtifactTool(tool.name);
        const kept = artifactTool ? artifactToolOutput(artifactTool, block.content) : output;
        const subject = artifactTool && artifactToolResultSubject(kept);
        await text(tool.key, 'tool-output', kept);
        await emit({
          kind: 'action-update',
          key: tool.key,
          state: block.is_error ? 'failed' : 'completed',
          ...(subject ? { subject } : {}),
          ...(block.is_error
            ? {
                error: {
                  code: 'TOOL_FAILED',
                  message: claudeToolError(output, workspace),
                  ...(claudeToolFailureReason(output)
                    ? { reason: claudeToolFailureReason(output)! }
                    : {}),
                },
              }
            : {}),
        });
        tools.delete(toolId);
        const group = groups.get(tool.parent)!;
        group.failed ||= block.is_error === true;
        if (--group.remaining === 0) {
          await emit({
            kind: 'work-update',
            key: tool.parent,
            state: group.failed ? 'failed' : 'completed',
          });
          groups.delete(tool.parent);
        }
      }

      return;
    }

    if (frame.type !== 'result') {
      // A known type that is not the Turn's to publish here (a control frame the operation owns).
      throw new ClaudeProtocolError(
        `It sent a ${shown(frame.type)} frame where SpecFlow does not take one.`,
      );
    }

    if (
      frame.subtype !== 'success' &&
      ![
        'error_during_execution',
        'error_max_turns',
        'error_max_budget_usd',
        'error_max_structured_output_retries',
      ].includes(string(frame.subtype))
    ) {
      throw new ClaudeProtocolError(
        `It sent a result of subtype ${shown(frame.subtype)}, which SpecFlow does not know.`,
      );
    }

    if (typeof frame.is_error !== 'boolean') {
      throw new ClaudeProtocolError();
    }

    // Deferred tools and background work are outside this supported subset.
    // Never turn a superficially successful envelope into a fabricated completion.
    const terminalReason =
      frame.terminal_reason == null ? undefined : string(frame.terminal_reason);
    const interrupted = ['aborted_streaming', 'aborted_tools'].includes(terminalReason ?? '');
    if (
      (!frame.is_error &&
        terminalReason !== undefined &&
        !['completed', 'aborted_streaming', 'aborted_tools'].includes(terminalReason)) ||
      (!frame.is_error && frame.stop_reason != null && frame.stop_reason !== 'end_turn') ||
      frame.deferred_tool_use != null ||
      (frame.origin != null && object(frame.origin).kind !== 'human')
    ) {
      throw new ClaudeProtocolError(
        `Its result ends with terminal reason ${shown(terminalReason ?? 'none')} and stop reason ${shown(frame.stop_reason ?? 'none')}, or with deferred or non-owner work, which SpecFlow does not support.`,
      );
    }

    const success = frame.subtype === 'success' && frame.is_error === false && !interrupted;
    if (success && (!correlated || tools.size)) {
      throw new ClaudeProtocolError('It reported success while tool calls were still open.');
    }

    if (!success) {
      await flushCommentary();
    } else {
      const answer = frame.result === undefined ? pending?.text : string(frame.result);
      if (answer) {
        await text('answer' + suffix(), 'answer', answer);
      }

      pending = undefined;
    }

    // Result usage is invocation-total. Assistant and partial-event usage are intentionally
    // excluded: adding those samples would count the same tokens twice. `modelUsage` must not
    // be used either: it is cumulative across `--resume` and includes subagent models, while
    // `usage` restarts with every invocation. Counters keep Claude's meaning (input excludes
    // cache reads and writes); `providers/usage.ts` owns that and the normalized total.
    const native = frame.usage === undefined ? undefined : object(frame.usage);
    const reported = new Set<keyof typeof turnUsage>();
    for (const [key, target] of [
      ['input_tokens', 'inputTokens'],
      ['output_tokens', 'outputTokens'],
      ['cache_read_input_tokens', 'cachedTokens'],
      ['cache_creation_input_tokens', 'cacheWriteTokens'],
    ] as const) {
      const value = native?.[key];
      if (value !== undefined) {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
          throw new ClaudeProtocolError();
        }

        reported.add(target);
        if (usageResults === 0 || turnUsage[target] !== undefined) {
          turnUsage[target] = (turnUsage[target] ?? 0) + value;
          if (!Number.isSafeInteger(turnUsage[target])) {
            throw new ClaudeProtocolError();
          }
        }
      }
    }

    for (const key of Object.keys(turnUsage) as (keyof typeof turnUsage)[]) {
      if (!reported.has(key)) {
        delete turnUsage[key];
      }
    }

    // A later result of the same Turn (`reopen`) reports its own part: added to the earlier
    // ones and published as the Turn's total, which supersedes the earlier total. A later
    // result without usage still supersedes it, leaving only what every result reported.
    if (native !== undefined || usageResults > 0) {
      await emit({
        kind: 'usage',
        sampleId: 'claude-result' + suffix(),
        basis: 'turn-total',
        counters: { ...turnUsage },
      });
    }

    usageResults++;

    if (frame.total_cost_usd !== undefined) {
      // Native result cost restores earlier spend on resume. It is an API cost
      // estimate reported by Claude, not a subscription billing statement.
      // Optional telemetry must not invalidate the authoritative Turn result.
      // Money is exact-only: unsupported precision is omitted, never silently
      // truncated or rounded into the durable monetary ledger.
      let amount: string | undefined;
      try {
        amount = monetaryAmount(frame.total_cost_usd);
      } catch {
        amount = undefined;
      }

      if (amount !== undefined) {
        const value = {
          currency: 'USD' as const,
          amount,
          basis: 'provider-reported' as const,
          meaning: 'api-equivalent' as const,
        };
        if (freshContext && round === 0) {
          await emit({
            kind: 'measurement',
            sampleId: 'claude-cost-baseline',
            baseline: true,
            metric: 'cost',
            basis: 'session-cumulative',
            value: { ...value, amount: '0' },
          });
        }

        await emit({
          kind: 'measurement',
          sampleId: 'claude-result-cost' + suffix(),
          metric: 'cost',
          basis: 'session-cumulative',
          value,
        });
      }
    }

    const unauthenticated = frame.api_error_status === 401 || authenticationError;
    const limited = !unauthenticated && (frame.api_error_status === 429 || rateLimitError);
    await emit(
      interrupted
        ? {
            kind: 'outcome',
            outcome: 'interrupted',
            error: { code: 'INTERRUPTED', message: 'Claude reported an interrupted operation.' },
          }
        : success
          ? { kind: 'outcome', outcome: 'completed' }
          : {
              kind: 'outcome',
              outcome: 'failed',
              error: unauthenticated
                ? {
                    code: 'PROVIDER_AUTH_REQUIRED',
                    message: 'Claude authentication is required.',
                  }
                : limited
                  ? {
                      code: 'PROVIDER_FAILED',
                      message: 'Claude quota or rate limit prevented the operation.',
                      reason: PROVIDER_LIMIT_REASON,
                      limit: rejectedLimit ?? { kind: 'unspecified' },
                    }
                  : {
                      code: 'PROVIDER_FAILED',
                      message: 'Claude reported an unsuccessful result.',
                    },
              ...(limited && rejectedLimitId !== undefined ? { limitId: rejectedLimitId } : {}),
            },
    );
    rejectedLimit = undefined;
    rejectedLimitId = undefined;
    rateLimitError = false;
    authenticationError = false;
    tools.clear();
    groups.clear();
    seen.clear();
    terminal = true;
  }

  return {
    get terminal() {
      return terminal;
    },
    /**
     * Publishes the commentary read so far, before an owner message Claude just took (it echoes the
     * message after the step it follows), so the conversation keeps their order.
     */
    async flush() {
      if (busy || terminal) {
        throw new ClaudeProtocolError();
      }

      await flushCommentary();
    },
    /**
     * The result just read is not the Turn's last: Claude took an owner message after it and runs on
     * in the same process (`--replay-user-messages` echoes it), so its outcome is superseded by the
     * next result's. Only right after a result.
     */
    async reopen() {
      if (!terminal || busy) {
        throw new ClaudeProtocolError();
      }

      terminal = false;
      round++;
      // The new round consumes tokens before its result reports them: until then the Turn's
      // usage is unknown, so a Turn ending without that result never reads as complete.
      await emit({
        kind: 'usage',
        sampleId: 'claude-reopen' + suffix(),
        basis: 'turn-total',
        counters: {},
      });
    },
    async accept(line: string) {
      if (terminal) {
        return;
      }

      if (busy) {
        throw new ClaudeProtocolError();
      }

      busy = true;
      try {
        if (Buffer.byteLength(line) > 1024 * 1024) {
          throw new ClaudeProtocolError();
        }

        let frame: ObjectValue;
        try {
          frame = object(JSON.parse(line));
        } catch {
          throw new ClaudeProtocolError();
        }

        if (typeof frame.type !== 'string') {
          throw new ClaudeProtocolError();
        }

        // A frame SpecFlow does not act on is ignored before anything reads it: no correlation, no
        // deduplication, no effect. An unknown one is said once per kind in the Turn and logged.
        const skipped = ignoredClaudeFrame(frame);
        if (skipped) {
          if (!skipped.harmless && !ignored.has(skipped.kind)) {
            ignored.add(skipped.kind);
            onIgnored?.(skipped.kind);
            const byOverride = ignoredUnknownFrames?.has(skipped.kind) ?? false;
            await text(
              `ignored-frame:${skipped.kind}${suffix()}`,
              'commentary',
              byOverride
                ? `Claude sent output SpecFlow does not know (${skipped.kind}). Ignored by local compatibility override.`
                : `Claude sent output SpecFlow does not know (${skipped.kind}). SpecFlow ignored it and the Turn went on.`,
              'warning',
            );
          }

          return;
        }

        if (frame.type === 'system' && frame.subtype === 'thinking_tokens') {
          // Estimates are advisory progress. Validate and ignore before
          // the UUID ledger so long thinking cannot exhaust lifecycle deduplication.
          identifier(frame.uuid);
          if (
            identifier(frame.session_id) !== expectedSessionId ||
            !Number.isSafeInteger(frame.estimated_tokens) ||
            !Number.isSafeInteger(frame.estimated_tokens_delta)
          ) {
            throw new ClaudeProtocolError();
          }

          if (frame.user_message_uuid !== undefined) {
            identifier(frame.user_message_uuid);
          }

          await correlate(frame);

          return;
        }

        if (frame.type === 'tool_progress') {
          // Foreground shell progress also has task_id and may use an internal
          // bash-progress-* ID. It is not an action/result or background receipt.
          // A long-running tool also reports a liveness heartbeat (every 30 s) whose parent is
          // that tool's own open call of this Turn; a subagent's progress has another parent.
          identifier(frame.uuid);
          identifier(frame.tool_use_id);
          const name = identifier(frame.tool_name);
          const parent =
            frame.parent_tool_use_id === null ? undefined : identifier(frame.parent_tool_use_id);
          if (
            identifier(frame.session_id) !== expectedSessionId ||
            !allowedTools.includes(name) ||
            (parent !== undefined &&
              (frame.heartbeat !== true ||
                tools.get(parent)?.name !== name ||
                // Recorded heartbeats name the call: `<parent>-heartbeat-<n>`, never the call itself.
                !String(frame.tool_use_id).startsWith(parent + '-heartbeat-'))) ||
            !Number.isSafeInteger(frame.elapsed_time_seconds) ||
            (frame.heartbeat !== undefined && typeof frame.heartbeat !== 'boolean') ||
            frame.subagent_type !== undefined ||
            frame.subagent_retry !== undefined
          ) {
            throw new ClaudeProtocolError();
          }

          if (frame.task_id !== undefined) {
            identifier(frame.task_id);
          }

          await correlate(frame);

          return;
        }

        // Native UUID deduplication is bounded. Never evict then replay an old event as new.
        // Sibling assistant envelopes can share message.id. Only the outer UUID identifies
        // a native event; requiring it avoids confusing tool siblings with changed duplicates.
        if (frame.type === 'assistant') {
          identifier(frame.uuid);
        }

        const nativeId = frame.uuid;
        if (nativeId !== undefined) {
          const id = frame.type + ':' + identifier(nativeId);
          const hash = createHash('sha256').update(line).digest('hex');
          const previous = seen.get(id);
          if (previous !== undefined) {
            if (previous !== hash) {
              throw new ClaudeProtocolError();
            }

            return;
          }

          if (seen.size >= 4096) {
            throw new ClaudeProtocolError();
          }

          seen.set(id, hash);
        }

        await consume(frame);
      } finally {
        busy = false;
      }
    },
    /** `reason` says why no authoritative result arrived; it also stays in the conversation. */
    async end(reason?: string) {
      if (terminal) {
        return;
      }

      if (busy) {
        throw new ClaudeProtocolError();
      }

      try {
        await flushCommentary();
        if (reason) {
          await text('provider-error', 'commentary', reason, 'error');
        }
      } finally {
        // Why the operation ended is recorded even when a text before it cannot be stored.
        await emit({
          kind: 'lost',
          message: reason ?? 'Claude ended without an authoritative result.',
        });
      }

      tools.clear();
      groups.clear();
      seen.clear();
      terminal = true;
    },
  };
}
