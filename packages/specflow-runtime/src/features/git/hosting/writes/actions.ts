import { setTimeout as delay } from 'node:timers/promises';

import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  BranchRemoteErrorSchema,
  SQUASH_MESSAGE_MAX_BYTES,
  type MergeChangeRequestRequest,
  type MergeChangeRequestResult,
  type ReadyChangeRequestResult,
} from '@nevo/specflow-contracts/specs';
import { NewChangeRequestError } from '@nevo/specflow-engine';
import type { FastifyReply } from 'fastify';

import { contractRef } from '../../../../server/shared-contracts';
import { branchUpdateRefusal } from '../../../specs';
import { branchRemoteRefusal } from '../../remote/errors';
import { available, hostOf, withoutOpenChange } from '../answer';
import { mergedOf } from '../merged-changes';
import type { HostedBranch, HostingRead } from '../reads';
import type { BranchWrites, ChangeRequestHost } from '../source';
import { squashMessageBytes } from '../squash-text';
import { CreationRefusedError, RefusedAfterPushError } from './create';
import { mergeChangeRequest, MergingError } from './merge';
import { proposedDescription, proposedTitle } from './texts';

/**
 * What the routes that write to the Git host do (ADR 0048), for the branch of a Specification and for one
 * by its name. Who may do it, and whether SpecFlow writes to the branch at all, is for the route.
 */

export const WRITE_ERRORS = {
  400: contractRef(BranchRemoteErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  404: contractRef(BranchRemoteErrorSchema),
  409: contractRef(BranchRemoteErrorSchema),
  422: contractRef(BranchRemoteErrorSchema),
  503: contractRef(BranchRemoteErrorSchema),
} as const;

/** An answer about a merge does not wait longer for the fetch, which goes on. */
const FETCH_WAIT_MS = 10_000;

export const NOT_FETCHED = 'The remote was not fetched after a merge.';

/** Of a Specification without a branch of its own. */
const unread: HostingRead<HostedBranch> = {};

/**
 * Answers with what `action` gives, 404 when that is nothing, or its refusal. `undefined` (the demo):
 * there is no Engine to write with.
 */
export async function answerWrite(
  reply: FastifyReply,
  action: (() => Promise<unknown>) | undefined,
): Promise<void> {
  reply.header('Cache-Control', 'no-store');
  if (!action) {
    await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

    return;
  }

  try {
    const found = await action();
    await (found === undefined
      ? reply
          .code(404)
          .send({ code: 'CHANGE_REQUEST_NOT_FOUND', error: 'CHANGE_REQUEST_NOT_FOUND' })
      : reply.code(200).send(found));
  } catch (thrown) {
    const isPushed = thrown instanceof RefusedAfterPushError;
    const error: unknown = isPushed ? thrown.cause : thrown;
    const refusal =
      refusalBefore(error) ??
      // The state of the branch is for its own read, which knows what this caller may see.
      branchRemoteRefusal(error, () => undefined) ??
      branchUpdateRefusal(error);
    if (!refusal) {
      throw error;
    }

    await reply
      .code(refusal.status)
      .send({ ...refusal.body, ...(isPushed ? { pushed: true as const } : {}) });
  }
}

export async function readyHost(
  current: Pick<BranchWrites<never>, 'host'>,
): Promise<ChangeRequestHost> {
  const host = await current.host();
  if (host.status !== 'ready') {
    throw new CreationRefusedError('CHANGE_REQUEST_UNAVAILABLE', host.status);
  }

  return host;
}

/** What the form of a new change request starts with. `isOffering` false: there is no form now. */
export async function newChangeRequestOf<Ref>(
  current: BranchWrites<Ref>,
  ref: Ref,
  isOffering: () => Promise<boolean>,
) {
  const { answer: none, host } = await hostOf(current);
  if (host === undefined) {
    return none;
  }

  const { branch } = await current.branchOf(ref);
  const isPossible = await isOffering();
  const [read, template] = await Promise.all([
    branch === undefined ? unread : host.ofBranch(branch),
    host.template(),
  ]);
  const free = isPossible ? withoutOpenChange(read) : undefined;
  const isMoved = free?.moved === true;
  const draft = free && !isMoved ? await current.draft(ref, mergedOf(free)) : undefined;
  const failure =
    read.failure ?? (isMoved ? { kind: 'moved' as const } : draft ? template.failure : undefined);

  return {
    ...available(host, { readAt: read.readAt, failure }),
    ...(draft === undefined
      ? {}
      : typeof draft === 'string'
        ? { create: draft }
        : {
            create: 'available' as const,
            form: {
              branch: draft.branch,
              head: draft.head,
              base: draft.base,
              ...(draft.push !== undefined ? { push: draft.push } : {}),
              title: proposedTitle(draft),
              description: proposedDescription(template.value, draft),
            },
          }),
  };
}

/** `undefined`: the branch has none with this number. */
export async function markReadyOf<Ref>(
  current: BranchWrites<Ref>,
  ref: Ref,
  number: number,
): Promise<ReadyChangeRequestResult | undefined> {
  const host = await readyHost(current);
  const { branch } = await current.branchOf(ref);
  if (branch === undefined) {
    return undefined;
  }

  const sent = await host.markReady(number, branch);
  if (!sent.ok) {
    return { result: 'not-changed', reason: 'host-failure', failure: sent.failure };
  }

  switch (sent.value?.outcome) {
    case undefined:
      return undefined;
    case 'refused':
      return { result: 'not-changed', reason: sent.value.reason };
    case 'unknown':
      return { result: 'unknown' };
    case 'done':
      return { result: 'ready' };
  }
}

/**
 * Merges the commit the user saw, and fetches after it. Nothing is deleted. `undefined`: the branch has
 * none with this number. `onUnfetched` is told that the fetch failed, which changes nothing of the merge.
 */
export async function mergeOf<Ref>(
  current: BranchWrites<Ref>,
  ref: Ref,
  number: number,
  input: MergeChangeRequestRequest,
  onUnfetched: (error: unknown) => void,
): Promise<MergeChangeRequestResult | undefined> {
  const host = await readyHost(current);
  const { branch } = await current.branchOf(ref);
  if (branch === undefined) {
    return undefined;
  }

  const result = await mergeChangeRequest(host, branch, number, input);
  // It can have ended long after it was sent, and others have read it meanwhile.
  host.expire();
  if (result?.result === 'merged') {
    // The merge is done, whatever comes of this: a failure is shown with the remote.
    await Promise.race([
      current.fetch().catch(onUnfetched),
      delay(FETCH_WAIT_MS, undefined, { ref: false }),
    ]);
  }

  return result;
}

/** The host would cut it, so the commit would not have what the user saw. */
class MessageTooLongError extends Error {}

export function assertMessageFits(input: MergeChangeRequestRequest): void {
  if (
    'commitBody' in input &&
    squashMessageBytes(input.commitTitle, input.commitBody) > SQUASH_MESSAGE_MAX_BYTES
  ) {
    throw new MessageTooLongError();
  }
}

function refusalBefore(error: unknown) {
  if (error instanceof MessageTooLongError) {
    return {
      status: 400,
      body: { error: 'COMMIT_MESSAGE_TOO_LONG', code: 'COMMIT_MESSAGE_TOO_LONG' },
    };
  }

  if (error instanceof MergingError) {
    return { status: 409, body: { error: 'CHANGE_REQUEST_BUSY', code: 'CHANGE_REQUEST_BUSY' } };
  }

  if (!(error instanceof CreationRefusedError || error instanceof NewChangeRequestError)) {
    return undefined;
  }

  const { code, reason } = error;

  return { status: 409, body: { error: code, code, ...(reason !== undefined ? { reason } : {}) } };
}
