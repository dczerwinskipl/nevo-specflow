import type { ProjectCommit } from '@nevo/specflow-contracts/specs';
import type { BranchCommit } from '@nevo/specflow-engine';
import type { FastifyReply } from 'fastify';

import { branchUpdateRefusal } from '../../specs';

/** Sends what `action` gives, or its refusal. Without an action there is no Engine. */
export async function answer(
  reply: FastifyReply,
  action: (() => Promise<unknown>) | undefined,
): Promise<void> {
  reply.header('Cache-Control', 'no-store');
  if (!action) {
    await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

    return;
  }

  try {
    await reply.code(200).send(await action());
  } catch (error) {
    const refusal = branchUpdateRefusal(error);
    if (!refusal) {
      throw error;
    }

    await reply.code(refusal.status).send(refusal.body);
  }
}

/** The record of a commit names Specifications, which the caller may not be allowed to view. */
export const shownCommit = ({
  specflow: _specflow,
  parents,
  ...commit
}: BranchCommit): ProjectCommit => ({ ...commit, parents: [...parents] });
