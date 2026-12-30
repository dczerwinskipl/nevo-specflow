import { performance } from 'node:perf_hooks';

import { runningGitProcesses, type ClientRead } from '@nevo/specflow-engine';

export interface SlowReadLimits {
  /** A read that takes longer is written, also while it still runs. */
  readonly slowMs: number;
  /** A client that waited longer than this and left is written. */
  readonly leftMs: number;
  /** For this long the same outcome of the same route is only counted. */
  readonly quietMs: number;
}

const LIMITS: SlowReadLimits = { slowMs: 3_000, leftMs: 1_000, quietMs: 10_000 };

/**
 * Why a read was slow, in numbers only. The route is its pattern: nothing here names a
 * Specification, a branch, a file, a Git argument or an answer.
 */
export interface SlowRead {
  readonly method: string;
  readonly route: string;
  /** `running`: not answered yet. `left`: the client did not wait for the answer. */
  readonly outcome: 'running' | 'answered' | 'left';
  readonly ms: number;
  /** `ms`: the time during which at least one Git process of the read ran. `most`: at once. */
  readonly git: { readonly count: number; readonly ms: number; readonly most: number };
  readonly lockWaitMs: number;
  readonly hostMs: number;
  /** What the Runtime was doing when the read arrived. */
  readonly atArrival: { readonly reads: number; readonly git: number };
  /** How busy the Runtime's one thread was meanwhile. */
  readonly threadBusyPercent: number;
  /** Reads not written since the last such line. */
  readonly skipped?: number;
}

export interface FollowedRead {
  /** The answer is ready to be sent. */
  answered(): void;
  /** The connection of the read is over. */
  closed(): void;
}

export interface SlowReadLog {
  /** `streams`: whether an answer has begun, which for a stream never is a wait. */
  follow(
    route: { readonly method: string; readonly url: string | undefined },
    read: ClientRead,
    streams: () => boolean,
  ): FollowedRead;
}

/** Writes one line for a read that is slow or whose client gave up. */
export function createSlowReadLog(
  write: (entry: SlowRead) => void,
  limits: Partial<SlowReadLimits> = {},
): SlowReadLog {
  const { slowMs, leftMs, quietMs } = { ...LIMITS, ...limits };
  /** The reads without an answer; each tells whether that is still so. */
  const waiting = new Set<() => boolean>();
  /** By route and outcome, so it stays as small as the list of routes. */
  const written = new Map<string, { readonly at: number; skipped: number }>();

  function report(entry: SlowRead): void {
    const key = `${entry.route} ${entry.outcome}`;
    const last = written.get(key);
    const at = performance.now();
    if (last !== undefined && at - last.at < quietMs) {
      last.skipped += 1;

      return;
    }

    written.set(key, { at, skipped: 0 });
    write({ ...entry, ...(last?.skipped ? { skipped: last.skipped } : {}) });
  }

  return {
    follow({ method, url: route = 'unknown' }, read, streams) {
      const startedAt = performance.now();
      const thread = performance.eventLoopUtilization();
      const atArrival = {
        reads: [...waiting].filter((waits) => waits()).length,
        git: runningGitProcesses(),
      };
      const waits = () => !streams();
      waiting.add(waits);
      const tell = (outcome: SlowRead['outcome'], longerThan: number) => {
        const ms = Math.round(performance.now() - startedAt);
        if (ms < longerThan) {
          return;
        }

        report({
          method,
          route,
          outcome,
          ms,
          git: { count: read.git.count, ms: Math.round(read.git.ms), most: read.git.most },
          lockWaitMs: Math.round(read.lock.ms),
          hostMs: Math.round(read.host.ms),
          atArrival,
          threadBusyPercent: Math.round(performance.eventLoopUtilization(thread).utilization * 100),
        });
      };

      const timer = setTimeout(() => {
        if (waits()) {
          tell('running', 0);
        }
      }, slowMs);
      timer.unref();
      const end = (): boolean => {
        clearTimeout(timer);

        return waiting.delete(waits);
      };

      return {
        answered() {
          if (end()) {
            tell('answered', slowMs);
          }
        },
        closed() {
          if (end() && waits()) {
            tell('left', leftMs);
          }
        },
      };
    },
  };
}
