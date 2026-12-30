import { AsyncLocalStorage } from 'node:async_hooks';

import { outsideOfRequest } from '../project/request-verification-memo';
import { outsideOfRead } from './ask-once';

/** Work of one kind that may overlap: how often it started and how long any of it ran. */
export class WorkTally {
  #count = 0;
  #running = 0;
  #most = 0;
  #since = 0;
  #ms = 0;

  /** How many times it started. */
  get count(): number {
    return this.#count;
  }

  get running(): number {
    return this.#running;
  }

  /** The most that ran at once. */
  get most(): number {
    return this.#most;
  }

  /** The time during which at least one ran, up to now. */
  get ms(): number {
    return this.#ms + (this.#running > 0 ? performance.now() - this.#since : 0);
  }

  /** Counts one start; the returned function ends it, once. */
  start(): () => void {
    if (this.#running === 0) {
      this.#since = performance.now();
    }

    this.#count += 1;
    this.#running += 1;
    this.#most = Math.max(this.#most, this.#running);
    let ended = false;

    return () => {
      if (ended) {
        return;
      }

      ended = true;
      if (this.#running === 1) {
        this.#ms += performance.now() - this.#since;
      }

      this.#running -= 1;
    };
  }
}

/** The client of a read left, so its answer has no receiver. Never an answer about the repository. */
export class ClientLeftError extends Error {
  constructor() {
    super('The client left before the read ended.');
    this.name = 'ClientLeftError';
  }
}

/** One read for one client: it ends when the client leaves, and counts what the client waits for. */
export class ClientRead {
  readonly git = new WorkTally();
  readonly lock = new WorkTally();
  /** Requests to the Git host; the Runtime counts them. */
  readonly host = new WorkTally();
  readonly #stops = new Set<() => void>();
  #left = false;

  get left(): boolean {
    return this.#left;
  }

  /** The running Git reads end, and no other one starts. */
  leave(): void {
    this.#left = true;
    const stops = [...this.#stops];
    this.#stops.clear();
    for (const stop of stops) {
      stop();
    }
  }

  throwIfLeft(): void {
    if (this.#left) {
      throw new ClientLeftError();
    }
  }

  /** Calls `stop` when the client leaves; the returned function ends that. */
  whenLeft(stop: () => void): () => void {
    this.#stops.add(stop);

    return () => {
      this.#stops.delete(stop);
    };
  }

  /** Counts a Git read that runs, and calls `stop` when the client leaves before it ended. */
  startGit(stop: () => void): () => void {
    const ended = this.git.start();
    const release = this.whenLeft(stop);

    return () => {
      release();
      ended();
    };
  }
}

const scope = new AsyncLocalStorage<ClientRead | undefined>();

/**
 * Runs a read for one client. When the client leaves, its Git reads end, no other one starts and it
 * waits for no lock: each of them rejects at once with {@link ClientLeftError}. Commands that change a
 * repository, and work already done under a lock, are never cut off by it. Only for a read: an
 * operation goes on without its client, so it MUST NOT run in one.
 */
export function runClientRead<T>(read: ClientRead, work: () => T): T {
  return scope.run(read, work);
}

/**
 * Runs work whose result others get too (a shared request, a value kept in memory). It does not end
 * with the client that happened to start it, and takes nothing its read verified or asked.
 */
export function runSharedWork<T>(work: () => T): T {
  return scope.run(undefined, () => outsideOfRead(() => outsideOfRequest(work)));
}

export function currentClientRead(): ClientRead | undefined {
  return scope.getStore();
}

/**
 * A read whose result several clients wait for. It ends when the last of them has left, as the read of
 * a single client does; one that waits outside of a {@link ClientRead} never leaves.
 */
export class SharedRead<T> {
  readonly #read = new ClientRead();
  readonly #result: Promise<T>;
  #waiting = 0;

  constructor(work: () => Promise<T>) {
    this.#result = runClientRead(this.#read, () => outsideOfRead(() => outsideOfRequest(work)));
    // Without a client that still waits there is nobody to tell.
    this.#result.catch(() => undefined);
  }

  /** Everybody left before it ended: it has no result, and a new client needs a new one. */
  get isAbandoned(): boolean {
    return this.#read.left;
  }

  /** The result for whoever keeps it, without waiting for it as a client does. */
  get settled(): Promise<T> {
    return this.#result;
  }

  /** The result for the client of the current read. */
  async result(): Promise<T> {
    const client = currentClientRead();
    this.#waiting += 1;
    let release: (() => void) | undefined;
    const left = new Promise<never>((_, reject) => {
      release = client?.whenLeft(() => reject(new ClientLeftError()));
    });
    try {
      client?.throwIfLeft();

      return await Promise.race([this.#result, left]);
    } catch (error) {
      this.#waiting -= 1;
      if (this.#waiting === 0 && error instanceof ClientLeftError) {
        this.#read.leave();
      }

      throw error;
    } finally {
      release?.();
    }
  }
}
