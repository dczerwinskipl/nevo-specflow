import {
  GitCapabilityError,
  ProjectHomeError,
  SpecificationError,
  WorkspaceRegistryError,
} from '@nevo/specflow-engine';

import { isReplacedRepository } from '../../../server/replaced-repository';

/** What is wrong with the checkout of one Specification: only a person can put it right. */
const CHECKOUT_PROBLEMS = [
  'SPEC_WORKSPACE_UNAVAILABLE',
  'SPEC_WORKSPACE_MISMATCH',
  'SPEC_WORKSPACE_UNREADABLE',
  'SPEC_MANIFEST_MISSING',
  'SPEC_MANIFEST_INVALID',
] as const;

type CheckoutProblem = (typeof CHECKOUT_PROBLEMS)[number];

export type SpecsReadErrorCode = 'ENGINE_UNAVAILABLE' | CheckoutProblem | 'SPEC_SOURCE_UNAVAILABLE';

export class SpecsReadError extends Error {
  readonly code: SpecsReadErrorCode;

  constructor(code: SpecsReadErrorCode, message: string) {
    super(message);
    this.name = 'SpecsReadError';
    this.code = code;
  }
}

/** The code of a read that failed because of the checkout of the Specification, for its answer. */
export function checkoutProblemOf(error: unknown): { readonly code?: CheckoutProblem } {
  const code =
    error instanceof SpecsReadError
      ? CHECKOUT_PROBLEMS.find((problem) => problem === error.code)
      : undefined;

  return code === undefined ? {} : { code };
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
