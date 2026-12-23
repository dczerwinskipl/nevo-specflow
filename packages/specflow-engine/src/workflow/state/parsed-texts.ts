/**
 * Characters of record text kept with their parsed value, over all records of the process. Text and
 * value take about 12 bytes of heap per character (measured on a real run record), so this is about
 * 100 MiB at most; a record of 1600 attempts has about 5.5 million characters.
 */
export const REMEMBERED_CHARACTERS_MAX = 8 * 1024 * 1024;

const remembered = new Map<string, { readonly kind: string; readonly value: object }>();
let characters = 0;

/**
 * `parse(text)`, or the value an earlier call returned for exactly the same `text` and `kind`. One
 * operation reads a run record several times (its plan, the check before the publication, the check
 * of the text it stores), and parsing a long history is most of its time. The text itself is
 * the key, so nothing has to be invalidated: a file that changed has another text and is parsed.
 * Values are shared, so they are frozen; a failure is not remembered. The least recently used texts
 * are dropped past {@link REMEMBERED_CHARACTERS_MAX}.
 */
export function parsedOnce<T extends object>(
  kind: string,
  text: string,
  parse: (text: string) => T,
): T {
  const known = remembered.get(text);
  if (known?.kind === kind) {
    remembered.delete(text);
    remembered.set(text, known);

    return known.value as T;
  }

  const value = deepFreeze(parse(text));
  if (known === undefined && text.length <= REMEMBERED_CHARACTERS_MAX) {
    remembered.set(text, { kind, value });
    characters += text.length;
    for (const oldest of remembered.keys()) {
      if (characters <= REMEMBERED_CHARACTERS_MAX) {
        break;
      }

      remembered.delete(oldest);
      characters -= oldest.length;
    }
  }

  return value;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) {
      deepFreeze(entry);
    }
  }

  return value;
}
