import type { SpecFlowEngine } from '../../application';
import { GitCapabilityError } from '../../git/errors';
import { DocumentError } from '../../specs/document-rules/errors';
import { resolveSpecificationForRead } from '../../specs/discovery';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import { gitFailureCause } from './commit-changes/git';

/**
 * The project's Git policy and the Specification's available checkout; `SPEC_SOURCE_UNAVAILABLE`
 * with Git off (`git-off`) or the checkout unavailable (`checkout-unavailable`).
 */
export async function openCheckout(engine: SpecFlowEngine, specId: string) {
  const policy = (await readProjectGitPolicy(engine.context)).policy;
  if (!policy.enabled) {
    throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Git is off for this project.', {
      cause: 'git-off',
    });
  }

  const found = await resolveSpecificationForRead(engine, specId);
  if (found.status !== 'available') {
    throw new DocumentError(
      'SPEC_SOURCE_UNAVAILABLE',
      'The checkout of the Specification is unavailable.',
      { cause: 'checkout-unavailable' },
    );
  }

  return { policy, found };
}

/**
 * A Git failure of a read of the whole answer is the repository being unreadable now, with why
 * (`gitFailureCause`: a timeout, the output cap, unexpected output, no repository, no Git, a failed
 * read). A patch's own failure stays with its file (`readCommitFilePatches`).
 */
export async function readingRepository<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The repository cannot be read.', {
        cause: gitFailureCause(error),
      });
    }

    throw error;
  }
}
