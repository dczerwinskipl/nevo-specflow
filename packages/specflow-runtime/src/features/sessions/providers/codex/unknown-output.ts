import type { EmitFact } from '../driver';
import { nativeName } from '../stop';
import type { RpcMessage } from './rpc';

const unreadable = 'unreadable name';
/** A provider that keeps inventing names cannot grow the log or the conversation without limit. */
const maxLogged = 64;
const maxShown = 16;

/** Method names that may concern the result of the Turn. */
const resultMethod = /error|approval|permission|request|tool/iu;

function failed(status: unknown): boolean {
  const state =
    typeof status === 'object' && status !== null ? (status as { type?: unknown }).type : status;

  return typeof state === 'string' && /fail|error/iu.test(state);
}

/**
 * Codex output the adapter does not know: ignored, logged once per name, and never a reason to end
 * the Turn. What may bear on the Turn's result is also a warning in the conversation. Both name the
 * method or item type only, never the content.
 */
export function createUnknownCodexOutput(emit: EmitFact, log?: (name: string) => void) {
  const logged = new Set<string>();
  const shown = new Set<string>();
  function record(name: string) {
    if (!logged.has(name) && logged.size < maxLogged) {
      logged.add(name);
      log?.(name);
    }
  }

  async function warn(name: string, text: string) {
    if (shown.has(name) || shown.size >= maxShown) {
      return;
    }

    shown.add(name);
    await emit({
      kind: 'text',
      key: 'ignored-output:' + name,
      channel: 'commentary',
      text: text + ' SpecFlow ignored it and the Turn went on.',
      notice: 'warning',
    });
  }

  return {
    async notification({ method, params }: Pick<RpcMessage, 'method' | 'params'>) {
      const name = nativeName(method) ?? unreadable;
      record(name);
      if (resultMethod.test(method) || params.error != null || failed(params.status)) {
        await warn(name, `Codex sent output SpecFlow does not know (${name}).`);
      }
    },
    /** An item is work of the agent, so an unknown one always may bear on the result. */
    async item(type: string) {
      const name = 'item type ' + (nativeName(type) ?? unreadable);
      record(name);
      await warn(name, `Codex sent output SpecFlow does not know (${name}).`);
    },
    /** Output (`method`, a known one) of an item that never started. */
    async orphan(method: string) {
      const name = method + ' without an item';
      record(name);
      await warn(name, `Codex sent output for an item it never started (${method}).`);
    },
  };
}

export type UnknownCodexOutput = ReturnType<typeof createUnknownCodexOutput>;
