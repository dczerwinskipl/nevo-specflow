import { createHmac, randomBytes } from 'node:crypto';

import { currentChangeRequest, type HostingFailure } from '@nevo/specflow-contracts/specs';
import {
  currentClientRead,
  forgetGitAnswers,
  runSharedWork,
  type GitHostingSettings,
} from '@nevo/specflow-engine';

import type { RuntimeEnvironment } from '../../../config/local-environment';
import { readHostingCredential } from './credentials';
import type {
  GitHostingProvider,
  HostedChangeRequest,
  HostedDetails,
  HostedMerges,
  HostedProject,
  HostedRepository,
  HostedSquashMessage,
  HostingRequest,
  HostingResult,
} from './port';

/** An answer younger than this is given again, also to another tab or client. */
const MIN_AGE_MS = 15_000;
/** After a failure, so that a host in trouble is not asked by every client at once. */
const FAILED_MIN_AGE_MS = 3_000;
/** What the user or the time ends, so the next read tries at once. */
const RETRIED_AT_ONCE: readonly unknown[] = ['no-credentials', 'rate-limited'];
/** A read about every branch or change request at once says only a little of each. */
const OVERVIEW_MIN_AGE_MS = 60_000;
const ENTRIES_MAX = 200;
/** Change requests of one branch that a Specification shows; a query of this size costs one point. */
const BRANCH_LIMIT = 20;
/** Of each branch in the overview, to find the one it is about: a fork's may stand before it. */
const OVERVIEW_LIMIT = 3;

/** All open ones of a project; the Repository page says when there are more. */
const OPEN_LIMIT = 200;
/** Of each branch, for a name that was used again, and because a fork's may stand before it. */
const MERGED_LIMIT = 5;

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

/** What was read last. `expired`: something changed at the host since, and no newer read answered. */
export type LastRead<T> = HostingRead<T> & { readonly expired?: true };

/** The answer to one request, with a failure as the user reads it. */
export type HostAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: HostingFailure };

/** The change requests of one branch, newest first. */
export interface HostedBranch {
  readonly changes: readonly HostedChangeRequest[];
  /** See `HostedList`. */
  readonly fork: boolean;
  readonly head?: string;
  readonly moved?: true;
}

type Sending<T> = (
  provider: GitHostingProvider,
  request: HostingRequest,
) => Promise<HostingResult<T>>;

export interface HostingReads {
  /** `fresh`: sent now, for a decision that must not rest on an earlier answer. */
  ofBranch(
    target: HostingTarget,
    branch: string,
    options?: { readonly fresh?: boolean },
  ): Promise<HostingRead<HostedBranch>>;
  /** What `ofBranch` read last; `undefined` before its first answer. Sends nothing. */
  lastOfBranch(target: HostingTarget, branch: string): LastRead<HostedBranch> | undefined;
  /** `readAt` without a `value`: the branch has none with this number. */
  details(
    target: HostingTarget,
    number: number,
    branch: string,
    options?: { readonly fresh?: boolean },
  ): Promise<HostingRead<HostedDetails | undefined>>;
  /** The change request each branch is about (`currentChangeRequest`), of the branches with one. */
  current(
    target: HostingTarget,
    branches: readonly string[],
  ): Promise<HostingRead<ReadonlyMap<string, HostedChangeRequest>>>;
  /** What the whole project has at the host, with CI of its integration branch. */
  project(target: HostingTarget, integration: string): Promise<HostingRead<HostedProject>>;
  /**
   * What was merged from each of `branches`. A first read of just these that fails gives what is known
   * from a read about others; one that no answer was about is left out, as in `HostedMerges`.
   */
  merged(target: HostingTarget, branches: readonly string[]): Promise<HostingRead<HostedMerges>>;
  /** Not given again: a later commit can have another author. `readAt` as with `details`. */
  squashMessage(
    target: HostingTarget,
    number: number,
    branch: string,
  ): Promise<HostingRead<HostedSquashMessage | undefined>>;
  /** `readAt` without a `value`: the repository has no template. */
  template(target: HostingTarget): Promise<HostingRead<string | undefined>>;
  /** Sends one request whose answer is not kept. */
  ask<T>(target: HostingTarget, send: Sending<T>): Promise<HostAnswer<T>>;
  /** Sends a write once. Whatever comes of it, what was read before is old then. */
  write<T>(target: HostingTarget, change: Sending<T>): Promise<HostAnswer<T>>;
  /** Something changed at the host: every next read is sent, and keeps what is known if it fails. */
  expire(): void;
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

interface LastMerges {
  readonly value: HostedMerges;
  readonly readAt: string;
  readonly signIn: string;
}

/**
 * Requests to the Git host. What was read is kept in memory only: what others change there has no event here, so an
 * answer is given again for a short time and then read anew. Equal reads share one request, and the
 * last answer stays when a newer read fails. An operation that decides by an answer reads `fresh`,
 * and `expire` ends the short time early. A request goes on when the client that started it leaves.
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
  /** Of each repository the last answer about merged ones, whatever branches it was about. */
  const lastMerges = new Map<string, LastMerges>();

  const keyOf = (
    { provider, repository: { host, path } }: HostingTarget,
    about: readonly unknown[],
  ): string => JSON.stringify([provider.identity.id, host, path, ...about]);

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

  /** Counts the time the current client's read takes at the host. */
  const counted = <T>(asked: Promise<T>): Promise<T> =>
    asked.finally(currentClientRead()?.host.start());

  /** An answer the host was waited for: the branch can have been switched meanwhile. */
  const waited = <T>(answer: Promise<T>): Promise<T> => answer.finally(forgetGitAnswers);

  const read = <T>(...asked: Parameters<typeof shared<T>>): Promise<HostingRead<T>> =>
    counted(shared(...asked));

  function shared<T>(
    target: HostingTarget,
    about: readonly unknown[],
    minAge: number,
    load: (request: HostingRequest) => Promise<HostingResult<T>>,
    fresh = false,
  ): Promise<HostingRead<T>> {
    const entry = entryOf(keyOf(target, about));
    if (fresh) {
      expireEntry(entry);
    }

    const { last, sentAt } = entry;
    if (entry.running !== undefined) {
      return waited(entry.running as Promise<HostingRead<T>>);
    }

    const held = last.failure === undefined ? minAge : FAILED_MIN_AGE_MS;
    const again = RETRIED_AT_ONCE.includes(last.failure?.kind);
    if (sentAt !== undefined && !again && now() - sentAt < held) {
      return Promise.resolve(last as HostingRead<T>);
    }

    const running: Promise<HostingRead<T>> = runSharedWork(() =>
      send(target, last as HostingRead<T>, load),
    )
      .then(({ answer, at }) => {
        // Not after it expired: a read that was sent later may have answered already.
        if (entry.running === running) {
          entry.last = answer;
          entry.sentAt = at;
        }

        return answer;
      })
      .finally(() => {
        if (entry.running === running) {
          delete entry.running;
        }
      });
    entry.running = running;

    return waited(running);
  }

  async function send<T>(
    target: HostingTarget,
    { value, readAt }: HostingRead<T>,
    load: (request: HostingRequest) => Promise<HostingResult<T>>,
  ): Promise<{ readonly answer: HostingRead<T>; readonly at: number }> {
    const at = now();
    const result = await ask(target, load);

    return {
      at,
      answer: result.ok
        ? {
            ...(result.value !== undefined ? { value: result.value } : {}),
            readAt: new Date(at).toISOString(),
          }
        : {
            ...(value !== undefined ? { value } : {}),
            ...(readAt !== undefined ? { readAt } : {}),
            failure: result.failure,
          },
    };
  }

  /** Signs in and sends, unless the host said to wait. */
  async function ask<T>(
    target: HostingTarget,
    load: (request: HostingRequest) => Promise<HostingResult<T>>,
  ): Promise<HostAnswer<T>> {
    const { provider, repository } = target;
    const { host } = repository;
    const failed = (failure: HostingFailure) => ({ ok: false, failure }) as const;
    const limited = (until: number) =>
      failed({ kind: 'rate-limited', retryAt: new Date(until).toISOString() });
    const until = limitedUntil.get(host);
    if (until !== undefined && until > now()) {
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
      if (result.retryAt !== undefined) {
        limitedUntil.set(host, result.retryAt);
      }

      return result;
    }

    const { kind, retryAt } = result.failure;
    if (kind === 'rate-limited' && retryAt !== undefined) {
      limitedUntil.set(host, retryAt);

      return limited(retryAt);
    }

    return failed({ kind, ...(kind === 'auth' ? { signIn } : {}) });
  }

  /**
   * Of `asked` what the last answer about other branches of the repository says, for a read that failed
   * and has no answer of its own: a merge stays merged. Only for the sign-in that got it.
   */
  async function earlierMerges(
    target: HostingTarget,
    asked: readonly string[],
  ): Promise<HostingRead<HostedMerges>> {
    const { value, readAt, signIn } = lastMerges.get(keyOf(target, ['merged'])) ?? {};
    if (value === undefined || readAt === undefined) {
      return {};
    }

    const { token } = await waited(runSharedWork(() => credential(target)));
    if (token === undefined || signInOf(token) !== signIn) {
      return {};
    }

    const known = asked.flatMap((branch) => {
      const merges = value.get(branch);

      return merges ? [[branch, merges] as const] : [];
    });

    return { value: new Map(known), readAt };
  }

  const expire = () => entries.forEach(expireEntry);

  return {
    ofBranch: (target, branch, { fresh } = {}) =>
      read(
        target,
        ['branch', branch],
        MIN_AGE_MS,
        async (request) => {
          const result = await target.provider.list(request, [branch], BRANCH_LIMIT);

          if (!result.ok) {
            return result;
          }

          const { fork, moved, branches, heads } = result.value;
          const changes = branches.get(branch);
          const head = heads.get(branch);

          return changes
            ? {
                ok: true,
                value: {
                  changes,
                  fork,
                  ...(moved ? { moved } : {}),
                  ...(head !== undefined ? { head } : {}),
                },
              }
            : { ok: false, failure: { kind: 'other' } };
        },
        fresh,
      ),
    lastOfBranch: (target, branch) => {
      const { last, sentAt } = entries.get(keyOf(target, ['branch', branch])) ?? {};
      if (last === undefined || Object.keys(last).length === 0) {
        return undefined;
      }

      return {
        ...(last as HostingRead<HostedBranch>),
        ...(sentAt === undefined ? { expired: true } : {}),
      };
    },
    details: (target, number, branch, { fresh } = {}) =>
      read(
        target,
        ['details', number, branch],
        MIN_AGE_MS,
        (request) => target.provider.read(request, number, branch),
        fresh,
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
    project: (target, integration) =>
      read(target, ['project', integration], OVERVIEW_MIN_AGE_MS, (request) =>
        target.provider.project(request, { integration, limit: OPEN_LIMIT }),
      ),
    merged: async (target, branches) => {
      const asked = [...new Set(branches)].sort();
      const answer = await read(
        target,
        ['merged', ...asked],
        OVERVIEW_MIN_AGE_MS,
        async (request) => {
          const readAt = new Date(now()).toISOString();
          const result = await target.provider.merged(request, asked, MERGED_LIMIT);
          if (result.ok) {
            lastMerges.set(keyOf(target, ['merged']), {
              value: result.value,
              readAt,
              signIn: signInOf(request.token),
            });
          }

          return result;
        },
      );

      return answer.failure === undefined || answer.value !== undefined
        ? answer
        : { ...(await earlierMerges(target, asked)), failure: answer.failure };
    },
    // Nobody else gets the text, but a time to wait and a new commit are for everybody.
    squashMessage: (target, number, branch) =>
      counted(
        waited(
          runSharedWork(async () => {
            const { answer } = await send(target, {}, (request) =>
              target.provider.squashMessage(request, number, branch),
            );
            // Somebody pushed: who compares the two heads and reads the details gets the new one.
            const details = entries.get(keyOf(target, ['details', number, branch]));
            const known = details?.last as HostingRead<HostedDetails | undefined> | undefined;
            if (
              details &&
              answer.value &&
              known?.value?.change.headCommit !== answer.value.headCommit
            ) {
              expireEntry(details);
            }

            return answer;
          }),
        ),
      ),
    template: (target) =>
      read(target, ['template'], OVERVIEW_MIN_AGE_MS, (request) =>
        target.provider.template(request),
      ),
    ask: (target, load) => ask(target, (request) => load(target.provider, request)),
    write: async (target, change) => {
      try {
        return await ask(target, (request) => change(target.provider, request));
      } finally {
        expire();
      }
    },
    expire,
  };
}

/** Tells two tokens apart without keeping one. */
const SIGN_IN_KEY = randomBytes(32);
const signInOf = (token: string): string =>
  createHmac('sha256', SIGN_IN_KEY).update(token).digest('base64');

/** What is known stays; a read that runs still answers whoever waits for it, and is not shared. */
function expireEntry(entry: Entry): void {
  delete entry.sentAt;
  delete entry.running;
}
