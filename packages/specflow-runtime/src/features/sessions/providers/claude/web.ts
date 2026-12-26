import { webAddressRefusal } from '../../web-access/address';
import type { ClaudeMode } from './modes';
import { object } from './protocol';

/**
 * Claude's web tools. WebSearch runs at Anthropic. WebFetch opens the page from this computer, so
 * the host judges the address of every call before it runs; an answer never waits for a person.
 */
export const claudeWebTools = ['WebSearch', 'WebFetch'] as const;

const FETCH_HOOK = 'web-fetch';

/** `dontAsk` refuses what would ask, so there a hook of the host judges the call instead. */
function judgedByHook(mode: ClaudeMode): boolean {
  return mode.modeId === 'dontAsk';
}

/**
 * The native rules of a Turn with the web. Without an answer of the host a page is never opened: an
 * `ask` rule holds in every mode, `bypassPermissions` too.
 */
export function claudeWebRules(mode: ClaudeMode) {
  return { allow: ['WebSearch'], ask: judgedByHook(mode) ? [] : ['WebFetch'] };
}

/** What the `initialize` request registers for the web. */
export function claudeWebHooks(mode: ClaudeMode) {
  return judgedByHook(mode)
    ? { hooks: { PreToolUse: [{ matcher: 'WebFetch', hookCallbackIds: [FETCH_HOOK] }] } }
    : {};
}

/** The answer to a control request about WebFetch; `undefined` when the request is about another tool. */
export function answerClaudeWebFetch(
  frame: Record<string, unknown>,
  refusalOf: (address: unknown) => Promise<string | undefined> = webAddressRefusal,
): Promise<Record<string, unknown>> | undefined {
  const request = object(frame.request);
  if (request.subtype === 'can_use_tool' && request.tool_name === 'WebFetch') {
    const input = object(request.input);

    return refusalOf(input.url).then((refusal) =>
      refusal === undefined
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: refusal },
    );
  }

  if (request.subtype === 'hook_callback' && request.callback_id === FETCH_HOOK) {
    const call = object(request.input);
    const address = call.tool_name === 'WebFetch' ? object(call.tool_input).url : undefined;

    return refusalOf(address).then((refusal) => ({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: refusal === undefined ? 'allow' : 'deny',
        ...(refusal === undefined ? {} : { permissionDecisionReason: refusal }),
      },
    }));
  }

  return undefined;
}
