import { realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

import { ClientLeftError } from '../../git/client-read';
import { GitCapabilityError } from '../../git/errors';
import { assertSameRepository } from '../../git/repository-pin';
import { verifyCheckoutOnDisk, verifyProjectHomeOnDisk } from '../disk-verification';
import { resolveProjectHome, type ResolvedProjectHome } from '../home/home';
import { isReadRequest, memoizeVerification } from '../request-verification-memo';
import { WorkspaceRegistryError } from './registry/types';

/** Git and Project Home admission without linked-marker verification. */
export async function verifyWorkspaceMembership(
  context: ResolvedProjectHome,
  root: string,
): Promise<string> {
  if (!isAbsolute(root)) {
    throw new WorkspaceRegistryError(
      'REGISTRY_WORKSPACE_MISMATCH',
      'Workspace root must be absolute.',
    );
  }

  let canonical: string;
  try {
    canonical = await realpath(root);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }

    throw new WorkspaceRegistryError(
      'REGISTRY_WORKSPACE_UNAVAILABLE',
      'Registered workspace path is unavailable; binding is retained.',
    );
  }

  if (canonical !== root) {
    throw new WorkspaceRegistryError(
      'REGISTRY_WORKSPACE_MISMATCH',
      'Workspace root changed identity, moved or points through a symlink.',
    );
  }

  if (isReadRequest()) {
    // READ path: no Git. Identity proven at open + cheap on-disk evidence. The key has no `home:`
    // prefix on purpose: it is a disk check, not a Git answer about the home, and it is memoized only
    // in read-request scopes, which `forgetOperationVerification` never clears.
    await memoizeVerification('project-home-on-disk', () => verifyProjectHomeOnDisk(context));
    await verifyCheckoutOnDisk(context, canonical);

    return canonical;
  }

  try {
    const verified = await resolveProjectHome({
      cwd: canonical,
      projectRoot: context.project.homeRoot,
    });
    if (
      verified.project.projectId !== context.project.projectId ||
      verified.project.gitCommonDir !== context.project.gitCommonDir ||
      verified.workspace.root !== canonical
    ) {
      throw new WorkspaceRegistryError(
        'REGISTRY_WORKSPACE_MISMATCH',
        'Workspace belongs to a different Project Home or Git repository.',
      );
    }
  } catch (error) {
    // Without an answer of Git nothing is known about the checkout: that is not a mismatch.
    if (
      error instanceof WorkspaceRegistryError ||
      error instanceof GitCapabilityError ||
      error instanceof ClientLeftError
    ) {
      throw error;
    }

    // A replaced repository says so itself, with what to do.
    assertSameRepository(canonical);

    throw new WorkspaceRegistryError(
      'REGISTRY_WORKSPACE_MISMATCH',
      'Workspace Git/Project Home identity could not be verified.',
    );
  }

  return canonical;
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}
