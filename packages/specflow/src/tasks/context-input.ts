import type { CreateTaskInput } from '@nevo/specflow-engine';
import { InvalidArgumentError } from 'commander';

import { ReportedFailure } from '../exit-code';
import { readStructuredFile } from '../structured-input';

export type TaskContextEntry = NonNullable<CreateTaskInput['context']>[number];

const SHORTHAND_KINDS = {
  'task-doc': 'task-document',
  'spec-doc': 'specification-document',
  'project-doc': 'project-document',
  path: 'path',
  instructions: 'instructions',
} as const;

/** `<kind>:<id>#<section>`: one section of a document (not for `path` and `instructions`). */
const SECTION_SEPARATOR = '#';

/** `artifact:<kind>:<value>` marks a process artifact: awaited while missing, not refused. */
const ARTIFACT_PREFIX = 'artifact:';

/**
 * One `--context <kind>:<value>` entry; it is always required. The kinds are `task-doc`, `spec-doc`,
 * `project-doc` (a document id, optionally `<id>#<section>` for one section of it), `path` and
 * `instructions` (the text). The prefix `artifact:` marks a reference as a process artifact
 * (`artifact: true`; not for `instructions`). An optional entry or one with a note comes from
 * `--context-file`. The Engine validates the entry and that it (and its section) resolves.
 */
export function parseContextShorthand(text: string): TaskContextEntry {
  const artifact = text.startsWith(ARTIFACT_PREFIX);
  const body = artifact ? text.slice(ARTIFACT_PREFIX.length) : text;
  const separator = body.indexOf(':');
  const kind = separator < 0 ? '' : body.slice(0, separator);
  const value = separator < 0 ? '' : body.slice(separator + 1);
  if (!Object.hasOwn(SHORTHAND_KINDS, kind) || value.trim() === '') {
    throw new InvalidArgumentError(
      `"${text}" is not [artifact:]<kind>:<value> with a kind of ${Object.keys(SHORTHAND_KINDS).join(', ')}.`,
    );
  }

  const mapped = SHORTHAND_KINDS[kind as keyof typeof SHORTHAND_KINDS];
  if (mapped === 'instructions') {
    if (artifact) {
      throw new InvalidArgumentError(`"${text}": instructions cannot be an artifact.`);
    }

    return { kind: mapped, text: value, required: true };
  }

  const marker = artifact ? { artifact: true } : {};

  if (mapped === 'path') {
    return { kind: mapped, path: value, required: true, ...marker };
  }

  const at = value.indexOf(SECTION_SEPARATOR);
  if (at < 0) {
    return { kind: mapped, id: value, required: true, ...marker };
  }

  const id = value.slice(0, at);
  const section = value.slice(at + 1);
  if (id.trim() === '' || section.trim() === '') {
    throw new InvalidArgumentError(
      `"${text}" is not ${kind}:<id>#<section>: both the document id and the section are needed.`,
    );
  }

  return { kind: mapped, id, section, required: true, ...marker };
}

export function collectContext(value: string, previous: TaskContextEntry[]): TaskContextEntry[] {
  return [...previous, parseContextShorthand(value)];
}

/** A YAML or JSON list of entries, in the shape of the `context` of `task.yaml`. */
export async function readContextFile(
  cwd: string,
  path: string,
  stderr?: (line: string) => void,
): Promise<TaskContextEntry[]> {
  const parsed = await readStructuredFile(cwd, path, '--context-file', stderr);
  if (!Array.isArray(parsed)) {
    const message = `Invalid --context-file (${path}): expected a list of entries.`;
    if (stderr !== undefined) {
      stderr(`error: ${message}`);

      throw new ReportedFailure(message, 2);
    }

    throw new InvalidArgumentError(message);
  }

  return parsed as TaskContextEntry[];
}

export interface ContextOptions {
  readonly context?: readonly TaskContextEntry[];
  readonly contextFile?: string;
}

/** The entries of `--context-file`, then those of `--context`; undefined when neither is given. */
export async function contextOf(
  cwd: string,
  options: ContextOptions,
  stderr?: (line: string) => void,
): Promise<TaskContextEntry[] | undefined> {
  const given = options.context ?? [];
  if (options.contextFile === undefined && given.length === 0) {
    return undefined;
  }

  const fromFile =
    options.contextFile !== undefined
      ? await readContextFile(cwd, options.contextFile, stderr)
      : [];

  return [...fromFile, ...given];
}
