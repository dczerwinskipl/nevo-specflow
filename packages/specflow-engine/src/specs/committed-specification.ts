import type { ResolvedProjectHome } from '../project/home/home';
import type { WorkspaceRegistration } from '../project/workspace/registry/types';
import { executeGit } from '../git/process';
import { MANIFEST_MAX_BYTES } from './documents';
import { parseSpecificationManifestText, type SpecificationLocation } from './model';

/** What Git still knows of a Specification whose manifest is not on disk. */
export interface CommittedSpecification {
  /** The branch Create made for its worktree; it stays when the folder is deleted. */
  readonly branch?: string;
  /** From the manifest at the tip of that branch; absent when it has none. */
  readonly specification?: {
    readonly title: string;
    readonly key?: string;
    readonly location: SpecificationLocation;
  };
}

const MANIFESTS = ':(glob)specs/*/*/specification.yaml';
const MANIFEST = /^specs\/(active|archive)\/([^/]+)\/specification\.yaml$/u;

/**
 * Names a Specification that cannot be read from its checkout, by the last commit of the branch it was
 * created on, or of the main folder's HEAD. It only names it: what it says can be older than the lost
 * files, so nothing else is decided from it. Two Git processes, and it never fails.
 */
export async function readCommittedSpecification(
  context: ResolvedProjectHome,
  workspace: WorkspaceRegistration | undefined,
  specId: string,
): Promise<CommittedSpecification> {
  const branch = workspace?.kind === 'linked' ? workspace.branch : undefined;
  const tip =
    workspace?.kind === 'primary'
      ? 'HEAD'
      : branch === undefined
        ? undefined
        : `refs/heads/${branch}`;
  const specification =
    tip === undefined
      ? undefined
      : await manifestAt(context.project.homeRoot, tip, specId).catch(() => undefined);

  return {
    ...(branch !== undefined ? { branch } : {}),
    ...(specification ? { specification } : {}),
  };
}

async function manifestAt(
  root: string,
  tip: string,
  specId: string,
): Promise<CommittedSpecification['specification']> {
  const found = await executeGit(root, [
    'grep',
    // The names are parsed, also where the configuration of the person colours every output.
    '--no-color',
    '-l',
    '-z',
    '-F',
    '--full-name',
    '-e',
    specId,
    tip,
    '--',
    MANIFESTS,
  ]);
  for (const entry of found.exitCode === 0 ? found.stdout.split('\0') : []) {
    const path = entry.slice(tip.length + 1);
    const [, location, slug] = MANIFEST.exec(path) ?? [];
    if (location === undefined || slug === undefined) {
      continue;
    }

    const shown = await executeGit(root, ['cat-file', 'blob', `${tip}:${path}`], {
      maxOutputBytes: MANIFEST_MAX_BYTES,
    });
    const manifest =
      shown.exitCode === 0
        ? parseSpecificationManifestText(shown.stdout, slug, location as SpecificationLocation)
        : undefined;
    // Another manifest can name it.
    if (manifest?.specId === specId) {
      return {
        title: manifest.title,
        ...(manifest.key !== undefined ? { key: manifest.key } : {}),
        location: manifest.location,
      };
    }
  }

  return undefined;
}
