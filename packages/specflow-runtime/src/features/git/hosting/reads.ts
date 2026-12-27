import { currentChangeRequest, type HostingFailure } from '@nevo/specflow-contracts/specs';
import type { GitHostingSettings } from '@nevo/specflow-engine';

import type { RuntimeEnvironment } from '../../../config/local-environment';
import { readHostingCredential } from './credentials';
import type {
  GitHostingProvider,
  HostedChangeRequest,
  HostedDetails,
  HostedRepository,
  HostingRequest,
  HostingResult,
} from './port';

/** An answer younger than this is given again, also to another tab or client. */
const MIN_AGE_MS = 15_000;
/** After a failure, so that a host in trouble is not asked by every client at once. */
const FAILED_MIN_AGE_MS = 3_000;
/** What the user or the time ends, so the next read tries at once. */
const RETRIED_AT_ONCE: readonly unknown[] = ['no-credentials', 'rate-limited'];
/** The list of Specifications asks about every branch at once and says only one thing of each. */
const OVERVIEW_MIN_AGE_MS = 60_000;
const ENTRIES_MAX = 200;
/** Change requests of one branch that a Specification shows; a query of this size costs one point. */
const BRANCH_LIMIT = 20;
/** Of each branch in the overview, to find the one it is about: a fork's may stand before it. */
const OVERVIEW_LIMIT = 3;

/** Which repository is read and how. */
export interface HostingTarget {
  readonly provider: GitHostingProvider;
  readonly repository: HostedRepository;
  readonly settings: GitHostingSettings;
}

/** What was read last, and why the newest read failed when it did. */
export interface HostingRead<T> {
  readonly value?: T;
  /** Absent: nothing was read yet. */
  readonly readAt?: string;
  readonly failure?: HostingFailure;
}

/** The change requests of one branch, newest first. */
export interface HostedBranch {
  readonly changes: readonly HostedChangeRequest[];
  /** See `HostedList`. */
  readonly fork: boolean;
}

export interface HostingReads {
  ofBranch(target: HostingTarget, branch: string): Promise<HostingRead<HostedBranch>>;
  /** `readAt` without a `value`: the branch has none with this number. */
  details(
    target: HostingTarget,
    number: number,
    branch: string,
  ): Promise<HostingRead<HostedDetails | undefined>>;
  /** The change request each branch is about (`currentChangeRequest`), of the branches with one. */
  current(
    target: HostingTarget,
    branches: readonly string[],
  ): Promise<HostingRead<ReadonlyMap<string, HostedChangeRequest>>>;
}

export interface HostingReadsOptions {
  /** Where a configured variable is looked up; default: the environment of the process. */
  readonly environment?: RuntimeEnvironment;
  readonly now?: () => number;
  readonly credential?: (target: HostingTarget) => ReturnType<typeof readHostingCredential>;
}

interface Entry {
  last: HostingRead<unknown>;
  /** When the read behind `last` was sent. */
  sentAt?: number;
  running?: Promise<HostingRead<unknown>>;
}

/**
 * Reads of the Git host, kept in memory only: what others change there has no event here, so an
 * answer is given again for a short time and then read anew. Equal reads share one request, and the
 * last answer stays when a newer read fails. Nothing decides an operation of SpecFlow by it.
 */
export function createHostingReads({
  now = Date.now,
  environment = process.env,
  credential = ({ provider, repository, settings }) =>
    readHostingCredential(repository.host, settings, provider.program, environment),
}: HostingReadsOptions = {}): HostingReads {
  const entries = new Map<string, Entry>();
  /** Hosts that said to wait, with the time they named. */
  const limitedUntil = new Map<string, number>();

  function entryOf(key: string): Entry {
    const entry = entries.get(key) ?? { last: {} };
    // The order of a Map is the order of insertion: the first one was used longest ago.
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > ENTRIES_MAX) {
      entries.delete(entries.keys().next().value!);
    }

    return entry;
  }

  function read<T>(
    target: HostingTarget,
    about: readonly unknown[],
    minAge: number,
    load: (request: HostingRequest) => Promise<HostingResult<T>>,
  ): Promise<HostingRead<T>> {
    const { host, path } = target.repository;
    const entry = entryOf(JSON.stringify([target.provider.identity.id, host, path, ...about]));
    const { last, sentAt } = entry;
    if (entry.running !== undefined) {
      return entry.running as Promise<HostingRead<T>>;
    }

    const held = last.failure === undefined ? minAge : FAILED_MIN_AGE_MS;
    const again = RETRIED_AT_ONCE.includes(last.failure?.kind);
    if (sentAt !== undefined && !again && now() - sentAt < held) {
      return Promise.resolve(last as HostingRead<T>);
    }

    const running = send(target, last as HostingRead<T>, load)
      .then(({ answer, at }) => {
        entry.last = answer;
        entry.sentAt = at;

        return answer;
      })
      .finally(() => {
        delete entry.running;
      });
    entry.running = running;

    return running;
  }

  async function send<T>(
    target: HostingTarget,
    { value, readAt }: HostingRead<T>,
    load: (request: HostingRequest) => Promise<HostingResult<T>>,
  ): Promise<{ readonly answer: HostingRead<T>; readonly at: number }> {
    const { provider, repository } = target;
    const { host } = repository;
    const at = now();
    const failed = (failure: HostingFailure) => ({
      at,
      answer: {
        ...(value !== undefined ? { value } : {}),
        ...(readAt !== undefined ? { readAt } : {}),
        failure,
      },
    });
    const limited = (until: number) =>
      failed({ kind: 'rate-limited', retryAt: new Date(until).toISOString() });
    const until = limitedUntil.get(host);
    if (until !== undefined && until > at) {
      return limited(until);
    }

    limitedUntil.delete(host);
    const found = await credential(target);
    const signIn =
      found.kind === 'variable'
        ? { variable: found.variable }
        : { command: provider.program.signInCommand(host) };
    if (found.token === undefined) {
      return failed({ kind: 'no-credentials', signIn });
    }

    const result = await load({ repository, token: found.token });
    if (result.ok) {
      return {
        at,
        answer: {
          ...(result.value !== undefined ? { value: result.value } : {}),
          readAt: new Date(at).toISOString(),
        },
      };
    }

    const { kind, retryAt } = result.failure;
    if (kind === 'rate-limited' && retryAt !== undefined) {
      limitedUntil.set(host, retryAt);

      return limited(retryAt);
    }

    return failed({ kind, ...(kind === 'auth' ? { signIn } : {}) });
  }

  return {
    ofBranch: (target, branch) =>
      read(target, ['branch', branch], MIN_AGE_MS, async (request) => {
        const result = await target.provider.list(request, [branch], BRANCH_LIMIT);

        if (!result.ok) {
          return result;
        }

        const { fork, branches } = result.value;
        const changes = branches.get(branch);

        return changes
          ? { ok: true, value: { changes, fork } }
          : { ok: false, failure: { kind: 'other' } };
      }),
    details: (target, number, branch) =>
      read(target, ['details', number, branch], MIN_AGE_MS, (request) =>
        target.provider.read(request, number, branch),
      ),
    current: (target, branches) => {
      const asked = [...new Set(branches)].sort();

      return read(target, ['current', ...asked], OVERVIEW_MIN_AGE_MS, async (request) => {
        const result = await target.provider.list(request, asked, OVERVIEW_LIMIT);

        return result.ok
          ? {
              ok: true,
              value: new Map(
                [...result.value.branches].flatMap(([branch, changes]) => {
                  const current = currentChangeRequest(changes);

                  return current === undefined ? [] : [[branch, current] as const];
                }),
              ),
            }
          : result;
      });
    },
  };
}
