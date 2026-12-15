import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { sha256Hex } from '../../../hash';
import { resolveDocumentSection } from '../../../specs/documents/sections';
import { EXECUTION_DIRECTORY } from '../../../specs/execution-paths';
import { SPECIFICATION_ROOT } from '../../../specs/repository';
import { isAbsentFile, regularFileInside } from '../../checkout-paths';
import { AGENT_CONTEXT_REFERENCE_BYTES_MAX } from '../../limits';
import type { ContextFileFact, HashBudget } from '../../operations/agent-step-context';

/**
 * Whether a file a folder or glob reference lists is SpecFlow's own state, left out of its digest:
 * the run records of a Specification (any `.execution` folder below the Specification root) and anything
 * in the Engine's namespaces (`namespaces`, checkout-relative: the Project Home's configuration
 * folder and a local state root inside the checkout). The Engine writes them itself (a start writes
 * its run record), so they never change what the agent is briefed with.
 */
export function isEngineStatePath(path: string, namespaces: readonly string[]): boolean {
  const segments = path.split('/');

  return (
    (segments[0] === SPECIFICATION_ROOT && segments.slice(1, -1).includes(EXECUTION_DIRECTORY)) ||
    namespaces.some((namespace) => path === namespace || path.startsWith(`${namespace}/`))
  );
}

/**
 * A checkout-relative `path` as the checkout's directory entries spell it, segment by segment: equal
 * to `path` when every segment is written as named on disk; on a case-insensitive filesystem a
 * segment written in another letter case comes back as the entry's own spelling. A segment no entry
 * matches keeps its spelling.
 */
export async function checkoutSpelling(root: string, path: string): Promise<string> {
  const spelled: string[] = [];
  for (const segment of path.split('/')) {
    const names = await readdir(join(root, ...spelled)).catch(() => [] as string[]);
    spelled.push(
      names.includes(segment)
        ? segment
        : (names.find((name) => name.toLowerCase() === segment.toLowerCase()) ?? segment),
    );
  }

  return spelled.join('/');
}

/**
 * A regular file inside the checkout as a reference sees it: its size and the digest of the bytes
 * that were read (size and digest come from the same read). The digest is left out when the file is
 * over the per-file budget or the remaining aggregate `budget`; the caller refuses then. A symlinked
 * file, a folder, a missing file and a path that resolves outside the checkout are not files here.
 *
 * With `section` (a document reference that names one section, `resolveDocumentSection`), `bytes`
 * and `sha256` describe that section's bytes and `section` its full id and lines, so an edit
 * elsewhere in the file does not change the digest; a section that does not resolve comes back as
 * `sectionIssue` with the section ids it could mean. The whole file is read either way (and spends
 * the budget).
 */
export async function fileFact(
  root: string,
  path: string,
  budget: HashBudget,
  section?: string,
): Promise<ContextFileFact | undefined> {
  const file = await regularFileInside(root, path);
  if (!file) {
    return undefined;
  }

  try {
    const limit = Math.min(AGENT_CONTEXT_REFERENCE_BYTES_MAX, budget.remaining);
    if (file.size > limit) {
      return { path, bytes: file.size };
    }

    const bytes = await readFile(file.absolute);
    if (bytes.length > limit) {
      return { path, bytes: bytes.length };
    }

    budget.remaining -= bytes.length;
    if (section === undefined) {
      return { path, bytes: bytes.length, sha256: sha256Hex(bytes) };
    }

    const resolution = resolveDocumentSection(bytes.toString('utf8'), section);
    if (resolution.kind !== 'found') {
      return {
        path,
        bytes: bytes.length,
        sectionIssue: { reason: resolution.kind, candidates: resolution.candidates },
      };
    }

    const { id, startLine, endLine, text } = resolution.section;
    const sectionBytes = Buffer.from(text, 'utf8');

    return {
      path,
      bytes: sectionBytes.length,
      sha256: sha256Hex(sectionBytes),
      section: { id, startLine, endLine },
    };
  } catch (error) {
    if (isAbsentFile(error)) {
      return undefined;
    }

    throw error;
  }
}
