import type { EmitFact } from '../driver';
import { nativeName } from '../stop';
import type { RpcMessage } from './rpc';

const unreadable = 'unreadable name';
/** A provider that keeps inventing names cannot grow the log or the conversation without limit. */
const maxLogged = 64;
const maxShown = 16;

/** Method names that may concern the result of the Turn. */
const resultMethod = /error|approval|permission|request|tool/iu;

/**
 * Item types of ordinary work with nothing missing for the owner: the agent looked at an image, or
 * the recorded output of a function call (it has no status and is no action of its own).
 */
const informativeItems: ReadonlySet<string> = new Set(['imageView', 'functionCallOutput']);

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
  let logFull = false;
  let shownFull = false;
  function record(name: string) {
    if (logged.has(name) || logFull) {
      return;
    }

    if (logged.size >= maxLogged) {
      logFull = true;
      log?.(`more than ${String(maxLogged)} unknown names; the rest of this Turn is not logged`);

      return;
    }

    logged.add(name);
    log?.(name);
  }

  function notice(key: string, text: string) {
    return emit({ kind: 'text', key, channel: 'commentary', text, notice: 'warning' });
  }

  async function warn(name: string, text: string) {
    if (shown.has(name) || shownFull) {
      return;
    }

    if (shown.size >= maxShown) {
      shownFull = true;
      await notice(
        'ignored-output-limit',
        'Codex sent more output SpecFlow does not know. SpecFlow ignored it and shows no more of it in this Turn; the names are in the Runtime log.',
      );

      return;
    }

    shown.add(name);
    await notice('ignored-output:' + name, text + ' SpecFlow ignored it and the Turn went on.');
  }

  return {
    async notification({ method, params }: Pick<RpcMessage, 'method' | 'params'>) {
      const name = nativeName(method) ?? unreadable;
      record(name);
      if (resultMethod.test(method) || params.error != null || failed(params.status)) {
        await warn(name, `Codex sent output SpecFlow does not know (${name}).`);
      }
    },
    /** An item is work of the agent, so an unknown one may bear on the result unless listed. */
    async item(type: string) {
      const name = 'item type ' + (nativeName(type) ?? unreadable);
      record(name);
      if (!informativeItems.has(type)) {
        await warn(name, `Codex sent output SpecFlow does not know (${name}).`);
      }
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
