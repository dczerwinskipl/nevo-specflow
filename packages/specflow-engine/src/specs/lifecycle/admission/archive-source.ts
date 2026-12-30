import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { parse, stringify } from 'yaml';

import { executeGit } from '../../../git/process';
import { sha256Hex } from '../../../hash';
import { isExecutionStatePathOf, isHistoryPathOf } from '../../execution-paths';
import { ARCHIVE_FILES_MAX, ARCHIVE_FILE_MAX_BYTES, CLOSE_JOURNAL_GUARD_BYTES } from '../limits';
import { CloseOperationError } from '../model';
import { specificationFolderRefusal } from './refusals';

function invalid(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_PREFLIGHT', message);
}

/** Every file below the folder `relative`, in code-unit order; refuses what a Close cannot archive. */
export async function archivableFiles(root: string, relative: string): Promise<readonly string[]> {
  const folder = join(root, relative);
  const stat = await lstat(folder);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(folder)) !== folder) {
    throw invalid('Archive directory is missing or redirected.');
  }

  const files: string[] = [];
  let counted = 0;
  async function visit(rel: string): Promise<void> {
    for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
      const path = rel + '/' + e.name;
      if (e.isSymbolicLink() || (!e.isDirectory() && !e.isFile())) {
        throw specificationFolderRefusal('special-file', path);
      }

      if (e.isDirectory()) {
        await visit(path);
        continue;
      }

      if (!isHistoryPathOf(relative, path)) {
        counted += 1;
        if (counted > ARCHIVE_FILES_MAX) {
          throw specificationFolderRefusal('too-many-files', relative);
        }
      }

      if ((await lstat(join(root, path))).size > ARCHIVE_FILE_MAX_BYTES) {
        throw specificationFolderRefusal('file-too-large', path);
      }

      files.push(path);
    }
  }

  await visit(relative);

  // The durable journal validator orders portable paths by code-unit order,
  // not locale collation (which may disagree for punctuation or case).
  return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export async function absent(path: string): Promise<boolean> {
  try {
    await lstat(path);

    return false;
  } catch (e) {
    if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'ENOENT') {
      return true;
    }

    throw e;
  }
}

/**
 * The archived manifest: the parsed source without the legacy `status` key (archived is the
 * `specs/archive` location, not a field), so `archetype`, `documents`, `folders` and any unknown
 * top-level key survive archival unchanged.
 */
export function archivedManifestText(parsed: object): string {
  const { status: _legacy, ...manifest } = parsed as Record<string, unknown>;

  return stringify(manifest);
}

/**
 * The active Specification `plan` names in the checkout at `root`, checked for archiving without
 * any effect: refuses an existing destination, a missing or redirected source, files a Close does not
 * archive, an obsolete `change.yaml` and a manifest of another Specification.
 */
export async function inspectArchiveSource(
  root: string,
  plan: { readonly specId: string; readonly slug: string },
): Promise<{
  readonly sourcePath: string;
  readonly destinationPath: string;
  readonly files: readonly string[];
  readonly archivedManifest: string;
  /** Of the bytes `archivedManifest` is made of. */
  readonly manifestSha256: string;
}> {
  const oldPath = 'specs/active/' + plan.slug;
  const newPath = 'specs/archive/' + plan.slug;
  if (!(await absent(join(root, newPath)))) {
    throw specificationFolderRefusal('archive-exists', newPath);
  }

  const files = await archivableFiles(root, oldPath);
  if (!files.includes(oldPath + '/specification.yaml')) {
    throw invalid('Canonical specification.yaml missing.');
  }

  if (files.some((path) => path.endsWith('/change.yaml'))) {
    throw invalid('Obsolete change.yaml cannot be archived.');
  }

  const sourceManifest = await readFile(join(root, oldPath, 'specification.yaml'));
  const parsed = parse(sourceManifest.toString('utf8')) as unknown;
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    !('spec_id' in parsed) ||
    parsed.spec_id !== plan.specId ||
    !('id' in parsed) ||
    parsed.id !== plan.slug
  ) {
    throw invalid('Canonical source manifest identity cannot be proved.');
  }

  return {
    sourcePath: oldPath,
    destinationPath: newPath,
    files,
    archivedManifest: archivedManifestText(parsed),
    manifestSha256: sha256Hex(sourceManifest),
  };
}

/**
 * Every archived file must be in Git, the ancillary ones included. The only exception is the
 * Specification's execution state, which may be untracked (a new Task) or removed (a removed Task)
 * and goes into the archive commit. `unclean` is what `git status` reports in the checkout.
 */
export async function assertVersionedArchiveSource(
  root: string,
  directory: string,
  files: readonly string[],
  unclean: readonly { readonly status: string; readonly path: string }[],
): Promise<void> {
  const listed = await executeGit(root, ['ls-files', '-z', '--', directory], {
    maxOutputBytes: CLOSE_JOURNAL_GUARD_BYTES,
  });
  if (listed.exitCode !== 0) {
    throw invalid('Archive Git tracking state is unavailable.');
  }

  const tracked = new Set(listed.stdout.split('\0').filter(Boolean));
  const untracked = new Set(
    unclean.filter((entry) => entry.status === '??').map((entry) => entry.path),
  );
  const ignored = files.find((path) => !tracked.has(path) && !untracked.has(path));
  if (ignored !== undefined) {
    throw specificationFolderRefusal('ignored-files', ignored);
  }

  const physical = new Set(files);
  const uncommitted = [
    ...files.filter((path) => !tracked.has(path)),
    ...[...tracked].filter((path) => !physical.has(path)),
  ];
  if (uncommitted.some((path) => !isExecutionStatePathOf(directory, path))) {
    throw invalid('Archive directory contains non-versioned data.');
  }
}
