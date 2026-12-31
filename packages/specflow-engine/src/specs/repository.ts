import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { readManifestTextBounded } from './bounded-read';
import {
  SpecificationError,
  parseSpecificationManifestText,
  validateSpecificationSlug,
  type SpecificationLocation,
  type SpecificationManifest,
} from './model';

/** The checkout-relative folder that holds the Specifications (`<root>/active|archive/<slug>`). */
export const SPECIFICATION_ROOT = 'specs';

export interface WorkspaceSpecification extends SpecificationManifest {
  readonly relativeManifestPath: string;
  readonly relativeOverviewPath: string;
}

/**
 * Checkout-local canonical reader. Callers must select an Engine-verified root;
 * cross-worktree selection, local spec bindings and unavailable projections
 * belong to E2.T03, not to this repository.
 *
 * Deliberately never reads specs/index.generated.json or follows symlinks.
 */
export async function listWorkspaceSpecifications(
  workspaceRoot: string,
  /** Only Create admission may omit directories owned by manifest-writing journals. */
  skipActiveSlugs?: ReadonlySet<string>,
): Promise<readonly WorkspaceSpecification[]> {
  const specifications: WorkspaceSpecification[] = [];
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();

  for (const folder of await listSpecificationFolders(workspaceRoot)) {
    // Other directories still undergo strict manifest validation. The caller
    // may exclude only journal-owned incomplete Create publications.
    const isSkipped =
      folder.location === 'active' && !folder.isLink && skipActiveSlugs?.has(folder.name);
    if (isSkipped) {
      continue;
    }

    const specification = await readSpecificationFolder(workspaceRoot, folder);
    const { specId, slug } = specification;
    if (seenIds.has(specId) || seenSlugs.has(slug)) {
      throw new SpecificationError(
        'SPEC_CONFLICT',
        'Duplicate specification ID or slug in one checkout: ' + slug,
      );
    }

    seenIds.add(specId);
    seenSlugs.add(slug);
    specifications.push(specification);
  }

  return specifications;
}

/** An entry of `specs/active` or `specs/archive` that has to be a Specification. */
export interface SpecificationFolder {
  readonly location: SpecificationLocation;
  readonly name: string;
  /** Refused when it is read. */
  readonly isLink: boolean;
}

/** The active ones first, each by name; plain files beside them (a README) are none. */
export async function listSpecificationFolders(
  workspaceRoot: string,
): Promise<readonly SpecificationFolder[]> {
  await assertWorkspaceRoot(workspaceRoot);
  const specsRoot = join(workspaceRoot, SPECIFICATION_ROOT);
  if (!(await physicalDirectoryExists(specsRoot))) {
    return [];
  }

  const folders: SpecificationFolder[] = [];
  for (const location of ['active', 'archive'] as const) {
    const directory = join(specsRoot, location);
    if (!(await physicalDirectoryExists(directory))) {
      continue;
    }

    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    folders.push(
      ...entries
        .filter((entry) => entry.isSymbolicLink() || entry.isDirectory())
        .map((entry) => ({ location, name: entry.name, isLink: entry.isSymbolicLink() })),
    );
  }

  return folders;
}

/** The manifest of one folder, strictly validated. */
export async function readSpecificationFolder(
  workspaceRoot: string,
  { location, name, isLink }: SpecificationFolder,
): Promise<WorkspaceSpecification> {
  if (isLink) {
    throw new SpecificationError(
      'SPEC_SOURCE_INVALID',
      'Specification entry must not be a symbolic link: ' + name,
    );
  }

  let slug: string;
  try {
    slug = validateSpecificationSlug(name);
  } catch {
    throw new SpecificationError(
      'SPEC_SOURCE_INVALID',
      'Invalid specification directory name: ' + name,
    );
  }

  const base = join(workspaceRoot, SPECIFICATION_ROOT, location, slug);
  await requirePhysicalDirectory(base);
  // Fail closed for a deprecated manifest, duplicate candidate or case alias
  // by preferring the new filename. Exactly one physical source is allowed.
  const manifestEntries = (await readdir(base, { withFileTypes: true })).filter((item) =>
    /^(?:change|specification)\.yaml$/iu.test(item.name),
  );
  const manifestEntry = manifestEntries[0];
  if (manifestEntries.length !== 1 || manifestEntry?.name !== 'specification.yaml') {
    throw new SpecificationError(
      'SPEC_SOURCE_INVALID',
      'Specification directory must contain exactly one canonical manifest filename.',
    );
  }

  const manifestName = manifestEntry.name;
  const manifestPath = join(base, manifestName);
  await requirePhysicalFile(manifestPath);

  let content: string;
  try {
    const handle = await open(manifestPath, 'r');
    try {
      content = await readManifestTextBounded(handle);
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw new SpecificationError(
      'SPEC_SOURCE_INVALID',
      `Specification "${slug}" manifest could not be read.`,
      { cause: error },
    );
  }

  return {
    ...parseSpecificationManifestText(content, slug, location),
    relativeManifestPath: 'specs/' + location + '/' + slug + '/' + manifestName,
    relativeOverviewPath: 'specs/' + location + '/' + slug + '/overview.md',
  };
}

/** Explicit scope; not an active-first fallback that can hide duplicates. */
export async function readWorkspaceSpecification(
  workspaceRoot: string,
  specId: string,
  skipActiveSlugs?: ReadonlySet<string>,
): Promise<WorkspaceSpecification> {
  const specifications = await listWorkspaceSpecifications(workspaceRoot, skipActiveSlugs);
  const found = specifications.find((specification) => specification.specId === specId);
  if (!found) {
    throw new SpecificationError('SPEC_NOT_FOUND', 'Specification was not found in this checkout.');
  }

  return found;
}

async function assertWorkspaceRoot(root: string): Promise<void> {
  if (!isAbsolute(root)) {
    throw new SpecificationError('SPEC_SOURCE_INVALID', 'Workspace root must be absolute.');
  }

  await requirePhysicalDirectory(root);
  if ((await realpath(root)) !== root) {
    throw new SpecificationError(
      'SPEC_SOURCE_INVALID',
      'Workspace root must be the canonical physical checkout path.',
    );
  }
}

async function physicalDirectoryExists(path: string): Promise<boolean> {
  try {
    await requirePhysicalDirectory(path);

    return true;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }

    throw error;
  }
}

async function requirePhysicalDirectory(path: string): Promise<void> {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new SpecificationError('SPEC_SOURCE_INVALID', 'Spec source directory is redirected.');
  }
}

async function requirePhysicalFile(path: string): Promise<void> {
  let stat;
  try {
    stat = await lstat(path);
  } catch (error) {
    if (isMissing(error)) {
      throw new SpecificationError(
        'SPEC_SOURCE_INVALID',
        'Specification directory has no manifest: ' + path,
      );
    }

    throw error;
  }

  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new SpecificationError(
      'SPEC_SOURCE_INVALID',
      'Spec manifest must be a regular file: ' + path,
    );
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
