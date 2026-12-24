import { parse, stringify } from 'yaml';

import { WorkflowError } from '../errors';
import { RUN_RECORD_GUARD_BYTES } from '../limits';

/** What the text formats of a stored run share (`./codec.ts`, `./run-workflow.ts`): YAML, bounds, refusals. */

export function corrupt(what: string): never {
  throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The stored ${what} is not valid.`);
}

/** Data in a format this SpecFlow does not know yet; see {@link refuseNewerVersion}. */
export class NewerFormatError extends WorkflowError {
  constructor(what: string) {
    super(
      'WORKFLOW_STATE_CORRUPT',
      `The stored ${what} was written by a newer SpecFlow version. Update SpecFlow to read it; the file is not damaged.`,
    );
  }
}

/** The one refusal of stored data whose format version is above the `known` one, whatever changed. */
export function refuseNewerVersion(value: unknown, known: number, what: string): void {
  const version = (value as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version > known) {
    throw new NewerFormatError(what);
  }
}

/** The corruption guard of a stored file (`../limits`) on read. */
function withinBytes(source: string, max: number, what: string): void {
  if (Buffer.byteLength(source, 'utf8') > max) {
    corrupt(what);
  }
}

export function parseYaml(source: string, what: string): unknown {
  withinBytes(source, RUN_RECORD_GUARD_BYTES, what);
  try {
    return parse(source, { maxAliasCount: 0 }) as unknown;
  } catch {
    return corrupt(what);
  }
}

/** Without aliases: a read accepts none. */
export const yamlOf = (value: unknown) =>
  stringify(value, { lineWidth: 0, aliasDuplicateObjects: false });

/**
 * The text to store, checked exactly as a later read checks it; nothing invalid is ever written. A
 * text over the corruption guard is a refusal of the change, not corrupt state.
 */
export function checkedText(
  text: string,
  maxBytes: number,
  read: (source: string) => unknown,
  what: string,
): string {
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The ${what} would exceed its stored size limit of ${String(maxBytes)} bytes.`,
    );
  }

  try {
    read(text);
  } catch (error) {
    if (error instanceof WorkflowError) {
      throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The ${what} to store is not valid.`);
    }

    throw error;
  }

  return text;
}
