import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { namesRecords } from '@nevo/specflow-engine';
import { parse } from 'yaml';

const WORKFLOWS = join('.github', 'workflows');
/** More names than this are counted. */
const NAMED = 2;

/**
 * How to skip the CI runs of a change that brings only Specifications, for a repository whose GitHub
 * workflows would run then. Which checks are required is not known here, so it says both ways.
 * It is advice: a file that cannot be read gives none, and none is ever changed.
 */
export async function ciSkipHint(root: string): Promise<string | undefined> {
  const names = await readdir(join(root, WORKFLOWS)).catch(() => []);
  const running: string[] = [];
  for (const name of names.filter((file) => /\.ya?ml$/u.test(file)).sort()) {
    const text = await readFile(join(root, WORKFLOWS, name), 'utf8').catch(() => '');
    if (runsForRecords(text)) {
      running.push(name);
    }
  }

  if (running.length === 0) {
    return undefined;
  }

  return [
    `${subject(running)} when only specs/ changes. To skip those runs:`,
    "- no required checks: add paths-ignore: ['specs/**']. Close then merges the archive after 3 minutes without a check.",
    '- required checks: use an if: on the job. A path filter would block the merge.',
  ].join('\n');
}

function subject(files: readonly string[]): string {
  const [first] = files;
  if (files.length === 1) {
    return `${first} also runs`;
  }

  const rest = files.length - NAMED;

  return rest > 0
    ? `${files.slice(0, NAMED).join(', ')} and ${rest} more also run`
    : `${files.join(' and ')} also run`;
}

/** Whether a workflow starts for a push or a pull request that changes only Specifications. */
export function runsForRecords(definition: string): boolean {
  if (namesRecords(definition)) {
    return false;
  }

  const events = triggers(definition);

  return ['push', 'pull_request'].some(
    (event) => events.has(event) && !startsElsewhere(events.get(event)),
  );
}

/** The events of `on`, which is a name, a list of names or a mapping, with the filters of each. */
function triggers(definition: string): ReadonlyMap<string, unknown> {
  let on: unknown;
  try {
    on = (parse(definition) as { readonly on?: unknown } | null)?.on;
  } catch {
    return new Map();
  }

  if (typeof on === 'string') {
    return new Map([[on, undefined]]);
  }

  if (Array.isArray(on)) {
    return new Map(on.map((event) => [String(event), undefined]));
  }

  return new Map(typeof on === 'object' && on !== null ? Object.entries(on) : []);
}

/** `paths` lists what starts it, and tags alone leave out every branch. */
function startsElsewhere(filters: unknown): boolean {
  if (typeof filters !== 'object' || filters === null) {
    return false;
  }

  const has = (key: string) => key in filters;

  return (
    has('paths') ||
    ((has('tags') || has('tags-ignore')) && !has('branches') && !has('branches-ignore'))
  );
}
