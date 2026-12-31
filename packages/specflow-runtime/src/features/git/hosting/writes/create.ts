import { setTimeout as delay } from 'node:timers/promises';

import type {
  ChangeRequestReference,
  CreateChangeRequestRequest,
  CreateChangeRequestResult,
  HostingFailure,
  HostingUnavailableReason,
} from '@nevo/specflow-contracts/specs';
import { BranchRemoteError, type BranchRef } from '@nevo/specflow-engine';

import { mergedOf } from '../merged-changes';
import type { HostedChangeRequest } from '../port';
import type { HostedBranch } from '../reads';
import type { BranchWrites, ChangeRequestHost } from '../source';
import type { CreationStage } from './creation-stages';
import { oneAtATime } from './one-at-a-time';

/** GitHub can need a moment until a new one is in its lists. */
const LOOK_AGAIN_MS = 2_000;

const referenceOf = ({
  number,
  reference,
  title,
  url,
}: HostedChangeRequest): ChangeRequestReference => ({ number, reference, title, url });

/** Refused before the host was asked for a pull request. Commits pushed before that stay there. */
export class CreationRefusedError extends Error {
  readonly code: 'CHANGE_REQUEST_BUSY' | 'CHANGE_REQUEST_STALE' | 'CHANGE_REQUEST_UNAVAILABLE';
  readonly reason: 'closing' | 'fork' | 'pull-first' | HostingUnavailableReason | undefined;

  /**
   * `CHANGE_REQUEST_BUSY`: another request creates one of the branch already, or with the `reason`
   * `closing` the Specification is being closed. Any other `reason` is for
   * `CHANGE_REQUEST_UNAVAILABLE`.
   */
  constructor(
    code: CreationRefusedError['code'],
    reason?: NonNullable<CreationRefusedError['reason']>,
  ) {
    super(code);
    this.code = code;
    this.reason = reason;
  }
}

/** The refusal in `cause` came after the push went through. */
export class RefusedAfterPushError extends Error {
  constructor(cause: unknown) {
    super('Refused after the push.', { cause });
  }
}

type Input = Omit<CreateChangeRequestRequest, 'operationId'>;

const whileCreating = oneAtATime(() => new CreationRefusedError('CHANGE_REQUEST_BUSY'));

/**
 * Pushes the branch when it is needed and creates the change request. No step is repeated: whatever
 * failed, the user can send the request again, and an open one is found before anything is sent. The
 * host refuses a second open one of a branch into the same base as well. Rejects with the refusal of
 * the push, or with a {@link RefusedAfterPushError}. `enter` is told each stage it comes to.
 */
export async function createChangeRequest<Ref extends BranchRef>(
  source: BranchWrites<Ref>,
  host: ChangeRequestHost,
  ref: Ref,
  input: Input,
  enter: (stage: CreationStage) => void,
  lookAgainMs = LOOK_AGAIN_MS,
): Promise<CreateChangeRequestResult> {
  return whileCreating(host.repository, input.branch, () =>
    create(source, host, ref, input, enter, lookAgainMs),
  );
}

async function create<Ref extends BranchRef>(
  source: BranchWrites<Ref>,
  host: ChangeRequestHost,
  ref: Ref,
  { push, head, ...input }: Input,
  enter: (stage: CreationStage) => void,
  lookAgainMs: number,
): Promise<CreateChangeRequestResult> {
  const { branch, base } = input;
  const look = async (): Promise<HostedBranch | HostingFailure> => {
    const { value, failure } = await host.ofBranch(branch, { fresh: true });

    return failure ?? value ?? { kind: 'other' };
  };

  /** One into another base is not what was asked for. */
  const openOf = ({ changes }: HostedBranch) =>
    changes.find((change) => change.state === 'open' && change.base === base);

  const failed = (failure: HostingFailure, pushed: boolean) =>
    ({ result: 'not-created', pushed, reason: 'host-failure', failure }) as const;

  /** The host would propose commits that nobody was shown. */
  const refuseOther = async (seen: HostedBranch): Promise<never> => {
    const failure = await source.fetch();
    if (failure !== undefined) {
      // Without the fetch the next form would show the same commit again.
      throw new BranchRemoteError(
        'PUSH_FAILED',
        'The remote has other commits and cannot be fetched.',
        { failure },
      );
    }

    if ((await source.creatable(ref, mergedOf(seen))) === 'pull-first') {
      throw new CreationRefusedError('CHANGE_REQUEST_UNAVAILABLE', 'pull-first');
    }

    throw new CreationRefusedError('CHANGE_REQUEST_STALE');
  };

  const before = await look();
  if (!('changes' in before)) {
    return failed(before, false);
  }

  const open = openOf(before);
  if (open) {
    return { result: 'exists', pushed: false, changeRequest: referenceOf(open) };
  }

  if (before.fork) {
    // A change request from it would go to the original repository.
    throw new CreationRefusedError('CHANGE_REQUEST_UNAVAILABLE', 'fork');
  }

  if (before.moved) {
    return failed({ kind: 'moved' }, false);
  }

  const { pushed } = await source.publish(
    {
      ...(typeof ref === 'string' ? { specId: ref } : {}),
      branch,
      head,
      base,
      ...(push !== undefined ? { push } : {}),
      merged: mergedOf(before),
    },
    () => enter('pushing'),
  );
  if (!pushed && before.head !== undefined && before.head !== head) {
    // Somebody pushed since the last fetch.
    return refuseOther(before);
  }

  enter('creating');
  let latest = before;
  if (pushed) {
    // A push can take minutes, and it can start something that opens one.
    const after = await look();
    if (!('changes' in after)) {
      return failed(after, pushed);
    }

    const opened = openOf(after);
    if (opened) {
      return { result: 'exists', pushed, changeRequest: referenceOf(opened) };
    }

    // Just after a push the host may still report the commit from before it.
    if (after.head !== undefined && after.head !== head && after.head !== before.head) {
      return refuseOther(after).catch((error: unknown) => {
        throw new RefusedAfterPushError(error);
      });
    }

    latest = after;
  }

  const sent = await host.create(input);
  if (!sent.ok) {
    return failed(sent.failure, pushed);
  }

  const write = sent.value;
  if (write.outcome === 'refused') {
    if (write.reason === 'branch-not-found') {
      // Deleted there since the last fetch: the next form then offers to push it. The answer stays.
      await source.fetch().catch(() => undefined);
    }

    return { result: 'not-created', pushed, reason: write.reason };
  }

  if (write.outcome === 'done') {
    if (write.value !== 'exists') {
      return { result: 'created', pushed, changeRequest: write.value };
    }

    const now = await look();
    const existing = 'changes' in now ? openOf(now) : undefined;

    return {
      result: 'exists',
      pushed,
      ...(existing ? { changeRequest: referenceOf(existing) } : {}),
    };
  }

  // It may exist: only one that was not there before is it.
  const known = new Set(latest.changes.map(({ number }) => number));
  for (const wait of [0, lookAgainMs]) {
    await delay(wait);
    const now = await look();
    const created =
      'changes' in now &&
      now.changes.find((change) => change.base === base && !known.has(change.number));
    if (created) {
      return { result: 'created', pushed, changeRequest: referenceOf(created) };
    }
  }

  return { result: 'unknown', pushed };
}
