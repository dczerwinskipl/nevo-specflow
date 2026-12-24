import { readGitBlob } from '../../../git/blob';
import { parseDefinitionYaml } from '../../../specs/definitions/yaml-parse';
import { RUN_RECORD_GUARD_BYTES } from '../../limits';
import { lsTree } from '../work-snapshot/git';

/**
 * The text of the file `path` (relative to `root`) in the `HEAD` of the checkout `root`, as Git stores
 * it: `undefined` when `HEAD` has no such regular file, and whenever Git cannot tell (no repository, no
 * commit, a failure or a timeout). Never throws: it decides only what the run history may hold
 * (ADR 0041), so it refuses nothing.
 */
export async function committedText(root: string, path: string): Promise<string | undefined> {
  try {
    const entry = (await lsTree(root, 'HEAD', [path])).get(path);

    return entry?.type === 'blob' && entry.mode !== '120000'
      ? (await readGitBlob(root, entry.oid, RUN_RECORD_GUARD_BYTES)).toString('utf8')
      : undefined;
  } catch {
    return undefined;
  }
}

/** The `instructions` of a committed definition file; `undefined` when it does not read as one. */
export function instructionsOf(definition: string | undefined): string | undefined {
  const parsed = definition === undefined ? undefined : parseDefinitionYaml(definition);
  const instructions = parsed?.ok
    ? (parsed.value as { instructions?: unknown } | null)?.instructions
    : undefined;

  return typeof instructions === 'string' ? instructions : undefined;
}
