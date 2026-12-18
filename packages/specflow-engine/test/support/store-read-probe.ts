// Measurement probe of the workflow store read profile (#436), test support only: production code
// stays unchanged. It counts `node:fs` calls (by kind, phase, path and bytes) and Git processes
// (count and wall time) by patching the built-in modules and syncing their ESM exports, and times
// wrapped functions (`vi.mock` factories in the benchmark replace module exports with `timedSync` /
// `timedAsync` wrappers). Everything records only while `record` runs; outside it the wrappers pass
// straight through.
import { AsyncLocalStorage } from 'node:async_hooks';
import childProcess from 'node:child_process';
import type { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

/** Where a measured call happened: inside Specification discovery, or in the store's own work. */
export type Phase = 'discovery' | 'store';

interface Recording {
  readonly fs: Map<string, { count: number; ms: number }>;
  readonly paths: Map<string, number>;
  bytes: number;
  readonly git: { count: number; ms: number; commands: Map<string, number> };
  readonly spans: Map<string, { count: number; inclusive: number; self: number }>;
}

const phase = new AsyncLocalStorage<Phase>();
let current: Recording | undefined;
const stack: { child: number }[] = [];

const phaseNow = (): Phase => phase.getStore() ?? 'store';

function bump<T extends { count: number }>(
  map: Map<string, T>,
  key: string,
  empty: () => T,
  apply: (entry: T) => void,
): void {
  const entry = map.get(key) ?? empty();
  entry.count += 1;
  apply(entry);
  map.set(key, entry);
}

function addSpan(name: string, inclusive: number, self: number): void {
  if (current === undefined) {
    return;
  }

  bump(
    current.spans,
    `${phaseNow()}:${name}`,
    () => ({ count: 0, inclusive: 0, self: 0 }),
    (entry) => {
      entry.inclusive += inclusive;
      entry.self += self;
    },
  );
}

/** A synchronous function whose inclusive and self time (nested wrapped calls excluded) is kept. */
export function timedSync<A extends unknown[], R>(
  name: string,
  fn: (...args: A) => R,
): (...args: A) => R {
  return function (this: unknown, ...args: A): R {
    if (current === undefined) {
      return fn.apply(this, args);
    }

    const frame = { child: 0 };
    stack.push(frame);
    const started = performance.now();
    try {
      return fn.apply(this, args);
    } finally {
      const elapsed = performance.now() - started;
      stack.pop();
      addSpan(name, elapsed, elapsed - frame.child);
      const parent = stack.at(-1);
      if (parent) {
        parent.child += elapsed;
      }
    }
  };
}

/**
 * An asynchronous function whose inclusive wall time is kept; with `as`, everything it awaits is
 * attributed to that phase.
 */
export function timedAsync<A extends unknown[], R>(
  name: string,
  fn: (...args: A) => Promise<R>,
  as?: Phase,
): (...args: A) => Promise<R> {
  return async function (this: unknown, ...args: A): Promise<R> {
    if (current === undefined) {
      return fn.apply(this, args);
    }

    const started = performance.now();
    const run = () => fn.apply(this, args);
    try {
      return await (as === undefined ? run() : phase.run(as, run));
    } finally {
      addSpan(name, performance.now() - started, 0);
    }
  };
}

const ASYNC_FS = [
  'access',
  'lstat',
  'stat',
  'readdir',
  'realpath',
  'open',
  'opendir',
  'readFile',
  'writeFile',
  'mkdir',
  'rename',
  'rm',
  'rmdir',
  'unlink',
] as const;
const SYNC_FS = [
  'existsSync',
  'lstatSync',
  'statSync',
  'readdirSync',
  'readFileSync',
  'realpathSync',
  'openSync',
  'readSync',
] as const;

function noteFs(kind: string, ms: number, path?: unknown): void {
  if (current === undefined) {
    return;
  }

  bump(
    current.fs,
    `${phaseNow()}:${kind}`,
    () => ({ count: 0, ms: 0 }),
    (entry) => (entry.ms += ms),
  );
  if (typeof path === 'string' || path instanceof URL) {
    const key = `${kind} ${String(path)}`;
    current.paths.set(key, (current.paths.get(key) ?? 0) + 1);
  }
}

let installed = false;

/** Patch `node:fs`, `node:fs/promises`, file handles and `child_process.spawn` (once per process). */
export function installProbe(): void {
  if (installed) {
    return;
  }

  installed = true;
  const promises = fs.promises as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const kind of ASYNC_FS) {
    const original = promises[kind]!;
    promises[kind] = async function (this: unknown, ...args: unknown[]) {
      if (current === undefined) {
        return original.apply(this, args);
      }

      const started = performance.now();
      try {
        const result = await original.apply(this, args);
        if (kind === 'readFile' && current !== undefined) {
          current.bytes += (result as { length: number }).length;
        }

        if (kind === 'open') {
          patchHandle(result as object);
        }

        return result;
      } finally {
        noteFs(kind, performance.now() - started, args[0]);
      }
    };
  }

  const sync = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const kind of SYNC_FS) {
    const original = sync[kind]!;
    const wrapped = function (this: unknown, ...args: unknown[]) {
      if (current === undefined) {
        return original.apply(this, args);
      }

      const started = performance.now();
      try {
        const result = original.apply(this, args);
        if (kind === 'readFileSync' && current !== undefined) {
          current.bytes += (result as { length: number }).length;
        }

        return result;
      } finally {
        noteFs(kind, performance.now() - started, args[0]);
      }
    };

    if (kind === 'realpathSync') {
      Object.assign(wrapped, { native: (original as unknown as { native: unknown }).native });
    }

    sync[kind] = wrapped;
  }

  const spawn = childProcess.spawn as unknown as (...args: unknown[]) => EventEmitter;
  (childProcess as unknown as Record<string, unknown>).spawn = function (
    this: unknown,
    ...args: unknown[]
  ) {
    const child = spawn.apply(this, args);
    const recording = current;
    if (recording !== undefined) {
      const started = performance.now();
      const command = Array.isArray(args[1]) ? String((args[1] as unknown[])[0]) : '?';
      const where = phaseNow();
      child.once('close', () => {
        recording.git.count += 1;
        recording.git.ms += performance.now() - started;
        const key = `${where}:${command}`;
        recording.git.commands.set(key, (recording.git.commands.get(key) ?? 0) + 1);
      });
    }

    return child;
  };

  syncBuiltinESMExports();
}

let handlePatched = false;

/** Count reads and stats through a `FileHandle` (`readRecordFile` reads through one). */
function patchHandle(handle: object): void {
  if (handlePatched) {
    return;
  }

  handlePatched = true;
  const prototype = Object.getPrototypeOf(handle) as Record<
    string,
    (...args: unknown[]) => unknown
  >;
  for (const kind of ['read', 'stat', 'readFile', 'close'] as const) {
    const original = prototype[kind]!;
    prototype[kind] = async function (this: unknown, ...args: unknown[]) {
      if (current === undefined) {
        return original.apply(this, args);
      }

      const started = performance.now();
      try {
        const result = await original.apply(this, args);
        if (kind === 'read' && current !== undefined) {
          current.bytes += (result as { bytesRead: number }).bytesRead;
        }

        if (kind === 'readFile' && current !== undefined) {
          current.bytes += (result as { length: number }).length;
        }

        return result;
      } finally {
        noteFs(`handle.${kind}`, performance.now() - started);
      }
    };
  }
}

export interface Profile {
  /** Calls by `<phase>:<kind>` with their summed wall time (concurrent calls overlap). */
  readonly fs: ReadonlyMap<string, { count: number; ms: number }>;
  /** `<kind> <path>` → calls, for repeated access to the same path. */
  readonly paths: ReadonlyMap<string, number>;
  readonly bytes: number;
  readonly git: {
    readonly count: number;
    readonly ms: number;
    readonly commands: ReadonlyMap<string, number>;
  };
  readonly spans: ReadonlyMap<string, { count: number; inclusive: number; self: number }>;
}

/** Run `work` with everything above recorded. */
export async function record<T>(work: () => Promise<T>): Promise<{ result: T; profile: Profile }> {
  const recording: Recording = {
    fs: new Map(),
    paths: new Map(),
    bytes: 0,
    git: { count: 0, ms: 0, commands: new Map() },
    spans: new Map(),
  };
  current = recording;
  try {
    const result = await work();

    return { result, profile: recording };
  } finally {
    current = undefined;
  }
}
