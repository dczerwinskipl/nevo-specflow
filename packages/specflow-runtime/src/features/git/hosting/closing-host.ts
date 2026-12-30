import type {
  HostingFailure,
  MergeChangeRequestRequest,
  MergeChangeRequestResult,
} from '@nevo/specflow-contracts/specs';
import type {
  ArchiveMergeInput,
  ClosingHost,
  ClosingPort,
  ClosingRequest,
  Creation,
  HostAnswer as ClosingAnswer,
  Merging,
  SpecFlowEngine,
} from '@nevo/specflow-engine';

import { mergedOf } from './merged-changes';
import type { HostedChangeRequest } from './port';
import type { HostedBranch, HostingRead } from './reads';
import {
  createEngineChangeRequestSource,
  type ChangeRequestHost,
  type ChangeRequestSource,
} from './source';
import { mergeChangeRequest, MergingError, type MergeTiming } from './writes/merge';

/** A merge takes the host a few seconds. A longer one is found by the next look of the closing. */
const TIMING: MergeTiming = { stepMs: 1_500, limitMs: 9_000, closedMs: 9_000 };

type NoAnswer = Extract<ClosingAnswer<never>, { readonly ok: false }>;

const SILENT: NoAnswer = { ok: false, reason: 'silent' };
const answered = <T>(value: T): ClosingAnswer<T> => ({ ok: true, value });

/** The same host for a Close outside the Runtime (the CLI), whose user has the whole project. */
export function localClosingPort(engine: SpecFlowEngine): ClosingPort {
  const source = createEngineChangeRequestSource(engine);

  return { host: () => closingHost(source), mayClose: () => Promise.resolve(true) };
}

/**
 * The project's Git host for a Close through a change request. Every read is sent now, because the
 * closing decides by it, and each write goes the way it goes for a user.
 */
export async function closingHost(
  source: ChangeRequestSource,
  timing = TIMING,
): Promise<ClosingHost> {
  const host = await source.host();
  if (host.status !== 'ready') {
    // Without `changeRequests` nothing else is called.
    const none = () => Promise.resolve(SILENT);

    return {
      capabilities: host.capabilities,
      requests: none,
      merged: none,
      create: none,
      merge: none,
      close: none,
    };
  }

  const changesOf = async (branch: string) => readNow(await host.ofBranch(branch, { fresh: true }));

  return {
    capabilities: host.capabilities,
    async requests(branch) {
      const read = await changesOf(branch);

      return read.ok ? answered(read.value.changes.map(requestOf)) : read;
    },
    async merged(branches) {
      const reads = await Promise.all(branches.map(changesOf));
      const missing = reads.find((read): read is NoAnswer => !read.ok);

      return missing ?? answered(reads.flatMap((read) => (read.ok ? mergedOf(read.value) : [])));
    },
    async create(input) {
      if (host.lastOfBranch(input.branch)?.value?.fork) {
        // It would go to the original repository.
        return answered<Creation>({ outcome: 'refused', reason: 'refused' });
      }

      const sent = await host.create({ ...input, draft: false });

      return sent.ok ? answered(creationOf(sent.value)) : noAnswer(sent.failure);
    },
    async merge(input) {
      const { withoutChecks = false } = input;
      const known = host
        .lastOfBranch(input.branch)
        ?.value?.changes.find(({ number }) => number === input.number);
      const request = known && confirmedOf(known, input);
      if (request === undefined) {
        return SILENT;
      }

      try {
        const result = await mergeChangeRequest(
          withoutChecks ? readyWhileUnchecked(host) : host,
          input.branch,
          input.number,
          request,
          timing,
        );
        // Whatever stands in the way now, the next look of the closing finds it.
        const isStale =
          withoutChecks &&
          result?.result === 'not-merged' &&
          ['ci-changed', 'blocked'].includes(result.reason);

        return isStale ? answered<Merging>({ outcome: 'stale' }) : mergingOf(result);
      } catch (error) {
        if (error instanceof MergingError) {
          // Somebody merges it from the page of the Specification.
          return answered<Merging>({ outcome: 'unknown' });
        }

        throw error;
      }
    },
    async close({ number, headCommit }) {
      const sent = await host.close(number, headCommit);
      if (!sent.ok) {
        return noAnswer(sent.failure);
      }

      if (sent.value === undefined) {
        return answered('gone');
      }

      return answered(sent.value.outcome === 'done' ? sent.value.value : 'unknown');
    },
  };
}

function readNow({ value, failure }: HostingRead<HostedBranch>): ClosingAnswer<HostedBranch> {
  if (failure !== undefined) {
    return noAnswer(failure);
  }

  return value === undefined ? SILENT : answered(value);
}

function noAnswer({ kind, retryAt }: HostingFailure): NoAnswer {
  return { ok: false, reason: reasonOf(kind), ...(retryAt !== undefined ? { retryAt } : {}) };
}

function reasonOf(kind: HostingFailure['kind']): NoAnswer['reason'] {
  switch (kind) {
    case 'no-credentials':
    case 'auth':
      return 'signed-out';
    case 'forbidden':
    case 'not-found':
    case 'moved':
      return 'no-access';
    case 'rate-limited':
    case 'unreachable':
    case 'timeout':
    case 'other':
      return 'silent';
  }
}

function requestOf(change: HostedChangeRequest): ClosingRequest {
  const { number, url, state, base, headCommit, mergeCommit, merge } = change;
  const ci = ciOf(change);

  return {
    number,
    url,
    state,
    base,
    headCommit,
    ...(mergeCommit !== undefined ? { mergeCommit } : {}),
    ...(ci !== undefined ? { ci } : {}),
    ...(merge !== undefined
      ? {
          merge: {
            state: isUnchecked(change) ? 'unchecked' : stateOf(merge.state),
            blockers: merge.blockers.map(({ kind }) => kind),
          },
        }
      : {}),
  };
}

/**
 * A check that nobody requires and that failed, still runs or may still come counts too: a closing
 * waits for all.
 */
function ciOf({ ci, merge, moreChecksMayCome }: HostedChangeRequest): ClosingRequest['ci'] {
  if (ci?.result !== 'passed') {
    return ci?.result;
  }

  if (merge?.ci === 'failed') {
    return 'failed';
  }

  return merge?.ci !== undefined || moreChecksMayCome ? 'running' : 'passed';
}

const isUnchecked = ({ ci, merge, needsNoChecks }: HostedChangeRequest): boolean =>
  needsNoChecks === true && ci?.result === 'not-started' && merge?.state === 'allowed-without-ci';

/**
 * The host for the merge of an archive without checks. Of the reads right around the merge only one
 * without any check is ready, and one whose checks have passed is not what was decided on. The rules for
 * the merge of a person stay as they are: they never see `needsNoChecks`.
 */
const readyWhileUnchecked = (host: ChangeRequestHost): ChangeRequestHost => ({
  ...host,
  async details(...asked) {
    const read = await host.details(...asked);
    const change = read.value?.change;
    if (change?.merge === undefined) {
      return read;
    }

    const { merge } = change;
    const state = isUnchecked(change)
      ? 'ready'
      : merge.state === 'ready'
        ? 'allowed-without-ci'
        : merge.state;

    return { ...read, value: { ...read.value, change: { ...change, merge: { ...merge, state } } } };
  },
});

function stateOf(
  state: NonNullable<HostedChangeRequest['merge']>['state'],
): NonNullable<ClosingRequest['merge']>['state'] {
  switch (state) {
    case 'ready':
    case 'blocked':
    case 'checking':
      return state;
    case 'queued':
    case 'auto':
      return 'underway';
    default:
      return 'other';
  }
}

function creationOf(
  write: Extract<Awaited<ReturnType<ChangeRequestHost['create']>>, { readonly ok: true }>['value'],
): Creation {
  switch (write.outcome) {
    case 'unknown':
      return write;
    case 'refused':
      switch (write.reason) {
        case 'nothing-new':
        case 'base-not-found':
        case 'branch-not-found':
          return { outcome: 'refused', reason: write.reason };
        default:
          return { outcome: 'refused', reason: 'refused' };
      }

    case 'done': {
      const { value } = write;

      return value === 'exists'
        ? { outcome: 'exists' }
        : { outcome: 'created', number: value.number, url: value.url };
    }
  }
}

/** The way the host offers first. `undefined`: it did not say how it merges this one. */
function confirmedOf(
  { title, merge }: HostedChangeRequest,
  { number, base, headCommit }: ArchiveMergeInput,
): MergeChangeRequestRequest | undefined {
  if (merge?.via === 'queue') {
    return { base, headCommit, via: 'queue' };
  }

  const method = merge?.defaultMethod;
  switch (method) {
    case undefined:
      return undefined;
    case 'squash':
      return {
        base,
        headCommit,
        via: 'merge',
        method,
        commitTitle: `${title} (#${String(number)})`,
        commitBody: '',
      };
    default:
      return { base, headCommit, via: 'merge', method };
  }
}

/** `refused` only when surely nothing runs at the host; a closed one can still be merged there. */
function mergingOf(result: MergeChangeRequestResult | undefined): ClosingAnswer<Merging> {
  if (result?.result === 'merged') {
    return answered({ outcome: 'merged' });
  }

  if (result?.result !== 'not-merged') {
    return result === undefined ? SILENT : answered({ outcome: 'unknown' });
  }

  switch (result.reason) {
    case 'host-failure':
      return result.failure === undefined ? SILENT : noAnswer(result.failure);
    case 'checking':
      return SILENT;
    case 'not-open':
      return answered({ outcome: 'unknown' });
    case 'ci-changed':
      return answered({ outcome: 'refused', reason: 'blocked' });
    default:
      return answered({ outcome: 'refused', reason: result.reason });
  }
}
