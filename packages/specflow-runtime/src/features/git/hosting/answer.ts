import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  ChangeRequestErrorSchema,
  type ChangeRequest,
  type ChangeRequestCheck,
} from '@nevo/specflow-contracts/specs';
import { runBranchRead, type CommitRange } from '@nevo/specflow-engine';
import type { FastifyReply } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { branchUpdateRefusal } from '../../specs';
import type { HostedChangeRequest, HostedCheck } from './port';
import type { HostedBranch, HostingRead } from './reads';
import { shownChange } from './shown-change';
import { findSkipHint } from './skip-hint';
import type { BranchesOnHost, ChangeRequestHost } from './source';

export const HOST_ERRORS = {
  400: contractRef(ChangeRequestErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(ChangeRequestErrorSchema),
  422: contractRef(ChangeRequestErrorSchema),
  503: contractRef(ChangeRequestErrorSchema),
} as const;

/** Also for an id of no Specification, and the name of no branch. */
export const HOST_ERRORS_OF_BRANCH = {
  ...HOST_ERRORS,
  404: contractRef(ChangeRequestErrorSchema),
} as const;

/** The parameter of one change request. Parameters are not converted to numbers. */
export const CHANGE_REQUEST_NUMBER = '^[1-9][0-9]{0,8}$';

/**
 * Answers with what `action` gives, 404 when that is nothing, or its refusal. Without a `source` there is
 * no Engine to ask.
 */
export async function answerFromHost<Source>(
  reply: FastifyReply,
  source: Source | undefined,
  action: (source: Source) => Promise<unknown>,
): Promise<void> {
  reply.header('Cache-Control', 'no-store');
  if (!source) {
    await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

    return;
  }

  try {
    const found = await runBranchRead(() => action(source));
    await (found === undefined
      ? reply
          .code(404)
          .send({ code: 'CHANGE_REQUEST_NOT_FOUND', error: 'CHANGE_REQUEST_NOT_FOUND' })
      : reply.code(200).send(found));
  } catch (error) {
    const refusal = branchUpdateRefusal(error);
    if (!refusal) {
      throw error;
    }

    await reply.code(refusal.status).send(refusal.body);
  }
}

/** The host to read, or the answer that there is none; nothing is sent for the latter. */
export async function hostOf(current: Pick<BranchesOnHost<never>, 'host'>) {
  const host = await current.host();
  if (host.status === 'ready') {
    return { host } as const;
  }

  const { status: reason, provider } = host;

  return {
    answer: { status: 'unavailable', reason, ...(provider ? { provider } : {}) },
  } as const;
}

export const available = (
  { provider }: ChangeRequestHost,
  { readAt, failure }: HostingRead<unknown>,
) => ({
  status: 'available' as const,
  provider,
  ...(readAt !== undefined ? { readAt } : {}),
  ...(failure !== undefined ? { failure } : {}),
});

/** The change requests of a branch, before the route says what its caller may do with them. */
export const listOfBranch = (
  host: ChangeRequestHost,
  read: HostingRead<HostedBranch>,
  {
    integration,
    behind,
    ranges,
    integrated = [],
  }: {
    readonly integration: string | undefined;
    readonly behind: number | undefined;
    /** What each one brings, in their order. */
    readonly ranges: readonly (CommitRange | undefined)[];
    /** What the list says of the ones whose work the integration branch has, in their order. */
    readonly integrated?: readonly ChangeRequest['integrated'][];
  },
) => ({
  ...available(host, read),
  changeRequests: (read.value?.changes ?? []).map((change, index) => {
    const known = integrated[index];

    return {
      ...shownChange(change, read, ranges[index]),
      ...(known !== undefined ? { integrated: known } : {}),
    };
  }),
  ...(integration !== undefined ? { integration } : {}),
  ...(behind !== undefined ? { behind } : {}),
});

function shownCheck({
  definition: _definition,
  moreMayCome: _moreMayCome,
  ...check
}: HostedCheck): ChangeRequestCheck {
  return check;
}

/** One change request of a branch with its checks; `undefined`: the branch has none with this number. */
export async function detailsOfBranch(
  host: ChangeRequestHost,
  number: number,
  branch: string,
  {
    root,
    ranges,
  }: {
    /** The checkout of the branch, whose workflow files say what CI could skip; absent: not said. */
    readonly root: string | undefined;
    readonly ranges: (
      changes: readonly HostedChangeRequest[],
    ) => Promise<readonly (CommitRange | undefined)[]>;
  },
) {
  const read = await host.details(number, branch);
  const { value, readAt } = read;
  if (readAt === undefined) {
    return available(host, read);
  }

  if (value === undefined) {
    return undefined;
  }

  const [skipHint, [range]] = await Promise.all([
    root === undefined ? undefined : findSkipHint(root, value, Date.parse(readAt)),
    ranges([value.change]),
  ]);

  return {
    ...available(host, read),
    changeRequest: shownChange(value.change, read, range),
    ...(value.checks !== undefined ? { checks: value.checks.map(shownCheck) } : {}),
    ...(skipHint !== undefined ? { skipHint } : {}),
  };
}

/** The text of a squash of it; `undefined`: the branch has none with this number. */
export async function squashMessageOfBranch(
  host: ChangeRequestHost,
  number: number,
  branch: string,
) {
  const read = await host.squashMessage(number, branch);
  const { value: message, failure } = read;

  return message === undefined && failure === undefined
    ? undefined
    : { ...available(host, read), ...(message !== undefined ? { message } : {}) };
}

/**
 * What the host knows of a branch that could have a new change request; `undefined`: there is one open,
 * whatever its base is, the repository is a fork, or nothing is known, as one may have been opened since.
 */
export const withoutOpenChange = ({
  value,
  failure,
}: HostingRead<HostedBranch>): HostedBranch | undefined =>
  failure !== undefined || value?.fork || value?.changes.some(({ state }) => state === 'open')
    ? undefined
    : value;
