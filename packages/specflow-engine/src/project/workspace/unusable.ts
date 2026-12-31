import { WorkspaceRegistryError } from './registry/types';

/**
 * Why one registered checkout cannot be used although its folder is there: it is not the checkout that
 * was registered (`mismatch`), or the system does not let SpecFlow read it (`unreadable`).
 */
export type UnusableCheckout = 'mismatch' | 'unreadable';

/** Answers of the file system about this folder; running out of memory or files is about the process. */
const UNREADABLE = new Set(['EACCES', 'EBUSY', 'EIO', 'ELOOP', 'EPERM']);

/**
 * Whether a failed verification of a linked checkout is about that checkout alone. Anything else (Git
 * did not answer, the registry or the repository of the project) is `undefined`: it holds for them all.
 */
export function unusableCheckout(error: unknown): UnusableCheckout | undefined {
  if (error instanceof WorkspaceRegistryError) {
    return error.code === 'REGISTRY_WORKSPACE_MISMATCH' ? 'mismatch' : undefined;
  }

  return UNREADABLE.has((error as NodeJS.ErrnoException | undefined)?.code ?? '')
    ? 'unreadable'
    : undefined;
}
