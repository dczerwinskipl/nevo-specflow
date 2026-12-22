import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { InvalidArgumentError } from 'commander';
import { parse } from 'yaml';

import { ReportedFailure } from './exit-code';

/** A YAML or JSON file (JSON is YAML) given to an option; the Engine validates the shape. */
export async function readStructuredFile(
  cwd: string,
  path: string,
  option: string,
  stderr?: (line: string) => void,
): Promise<unknown> {
  const fail = (message: string): never => {
    if (stderr !== undefined) {
      stderr(`error: ${message}`);

      throw new ReportedFailure(message, 2);
    }

    throw new InvalidArgumentError(message);
  };

  let text: string;
  try {
    text = await readFile(resolve(cwd, path), 'utf8');
  } catch (error) {
    return fail(
      `Cannot read ${option} (${path}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    return parse(text) as unknown;
  } catch (error) {
    return fail(
      `Invalid YAML or JSON in ${option} (${path}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** A whole number of at least 1 (an attempt number). */
export function parsePositiveInt(value: string): number {
  if (!/^[1-9][0-9]{0,8}$/u.test(value)) {
    throw new InvalidArgumentError('Must be a whole number, at least 1.');
  }

  return Number(value);
}
