import {
  GitCapabilityError,
  ProjectHomeError,
  SpecificationError,
  WorkspaceRegistryError,
} from '@nevo/specflow-engine';

import { isReplacedRepository } from '../../../server/replaced-repository';

export type SpecsReadErrorCode =
  | 'ENGINE_UNAVAILABLE'
  | 'SPEC_WORKSPACE_UNAVAILABLE'
  | 'SPEC_MANIFEST_MISSING'
  | 'SPEC_SOURCE_UNAVAILABLE';

export class SpecsReadError extends Error {
  readonly code: SpecsReadErrorCode;

  constructor(code: SpecsReadErrorCode, message: string) {
    super(message);
    this.name = 'SpecsReadError';
    this.code = code;
  }
}

/** The code of a read that failed because the files are missing: only a person can put them back. */
export function missingFilesOf(error: unknown): {
  readonly code?: 'SPEC_WORKSPACE_UNAVAILABLE' | 'SPEC_MANIFEST_MISSING';
} {
  const code = error instanceof SpecsReadError ? error.code : undefined;

  return code === 'SPEC_WORKSPACE_UNAVAILABLE' || code === 'SPEC_MANIFEST_MISSING' ? { code } : {};
}

/** Failures of the canonical source (Engine, registry, Project Home, Git) that a read answers with 503. */
export function isSpecsSourceError(error: unknown): boolean {
  if (isReplacedRepository(error)) {
    return false;
  }

  return (
    error instanceof SpecsReadError ||
    error instanceof SpecificationError ||
    error instanceof WorkspaceRegistryError ||
    error instanceof ProjectHomeError ||
    error instanceof GitCapabilityError
  );
}
