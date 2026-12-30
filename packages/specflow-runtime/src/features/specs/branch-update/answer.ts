import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { BranchUpdateErrorSchema } from '@nevo/specflow-contracts/specs';
import type { FastifyReply } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { branchUpdateRefusal } from './errors';

/** The refusals every route of a branch declares. */
export const BRANCH_ERRORS = {
  400: contractRef(BranchUpdateErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  404: contractRef(BranchUpdateErrorSchema),
  409: contractRef(BranchUpdateErrorSchema),
  422: contractRef(BranchUpdateErrorSchema),
  503: contractRef(BranchUpdateErrorSchema),
} as const;

/** Answers with what `action` gives, or its refusal. `undefined`: there is no Engine to ask. */
export async function answerOfBranch(
  reply: FastifyReply,
  action: (() => Promise<unknown>) | undefined,
): Promise<void> {
  reply.header('Cache-Control', 'no-store');
  if (!action) {
    await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

    return;
  }

  let result: unknown;
  try {
    result = await action();
  } catch (error) {
    const refusal = branchUpdateRefusal(error);
    if (!refusal) {
      throw error;
    }

    await reply.code(refusal.status).send(refusal.body);

    return;
  }

  await reply.code(200).send(result);
}
