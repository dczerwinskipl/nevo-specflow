import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { BranchRemoteErrorSchema } from '@nevo/specflow-contracts/specs';
import type { BranchRemoteState } from '@nevo/specflow-engine';
import type { FastifyReply } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { branchUpdateRefusal } from '../../specs';
import { branchRemoteRefusal } from './errors';

export const REMOTE_ERRORS = {
  400: contractRef(BranchRemoteErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(BranchRemoteErrorSchema),
  422: contractRef(BranchRemoteErrorSchema),
  503: contractRef(BranchRemoteErrorSchema),
} as const;

/** Also for an id of no Specification, and the name of no branch. */
export const REMOTE_ERRORS_OF_BRANCH = {
  ...REMOTE_ERRORS,
  404: contractRef(BranchRemoteErrorSchema),
} as const;

/**
 * Answers with what `action` gives, or its refusal, with the state of the branch as `present` shows it.
 * `undefined`: there is no Engine.
 */
export async function answerFromRemote(
  reply: FastifyReply,
  present: (state: BranchRemoteState) => unknown,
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
    const refusal = branchRemoteRefusal(error, present) ?? branchUpdateRefusal(error);
    if (!refusal) {
      throw error;
    }

    await reply.code(refusal.status).send(refusal.body);
  }
}
