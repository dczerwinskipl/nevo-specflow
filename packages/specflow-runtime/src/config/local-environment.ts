import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type RuntimeEnvironment = Readonly<Record<string, string | undefined>>;

const LINE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/u;
const QUOTED = /^(["'])(.*)\1$/u;

/** The values of a `.env` file: `NAME=value` on a line, taken as they are, without expansion. */
export function parseLocalEnvironment(text: string): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const line of text.replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    const [, name, written] = LINE.exec(line) ?? [];
    if (name !== undefined && written !== undefined) {
      const value = written.trim();
      values.set(name, QUOTED.exec(value)?.[2] ?? value);
    }
  }

  return values;
}

/**
 * The variables of the Runtime's process and, for a name it does not have, those of
 * `.nevo/local/.env`: the keys of outside services that only the Runtime uses. The file is read at
 * every access, so a key added now counts now. Nothing puts its values into `process.env`, so they
 * reach no other process.
 */
export function localEnvironment(
  projectRoot: string,
  host: RuntimeEnvironment = process.env,
): RuntimeEnvironment {
  const file = join(projectRoot, '.nevo', 'local', '.env');

  return new Proxy<Record<string, string | undefined>>(
    {},
    {
      get(_target, name) {
        if (typeof name !== 'string') {
          return undefined;
        }

        const set = host[name];
        if (set !== undefined) {
          return set;
        }

        try {
          return parseLocalEnvironment(readFileSync(file, 'utf8')).get(name);
        } catch {
          // No file, or one that cannot be read: the key counts as not set.
          return undefined;
        }
      },
    },
  );
}
