import { useSyncExternalStore } from 'react';

/**
 * A preference of this browser kept as JSON under one local-storage key, read through
 * `useSyncExternalStore` and re-read when it changes in this tab or another.
 *
 * Persistence is best effort: without a usable storage, or after a write the storage refused
 * (quota, privacy mode), the page keeps the choice in memory for its lifetime, and the storage is
 * the source again once a write succeeds.
 */
export interface LocalPreference<T> {
  /** The current value (the same object until it changes). */
  read(): T;
  /** Stores `next` (in this browser; in memory when storage is blocked) and notifies readers. */
  write(next: T): void;
  /** The value, re-read when it changes. */
  useValue(): T;
}

export function createLocalPreference<T>({
  key,
  parse,
  fallback,
}: {
  readonly key: string;
  /** The stored text read back; anything it does not understand reads as `fallback`. */
  readonly parse: (value: unknown) => T;
  /** The value before any choice, and of a stored text that is no JSON. */
  readonly fallback: T;
}): LocalPreference<T> {
  const listeners = new Set<() => void>();
  let cache: { raw: string | null; value: T } = { raw: null, value: fallback };
  let memory: T = fallback;
  // The last write did not reach the storage: `memory` is newer than it.
  let writeFailed = false;

  const storage = (): Storage | undefined => {
    try {
      return typeof window === 'undefined' ? undefined : window.localStorage;
    } catch {
      return undefined;
    }
  };

  const parseRaw = (raw: string | null): T => {
    if (!raw) {
      return fallback;
    }

    try {
      return parse(JSON.parse(raw));
    } catch {
      return fallback;
    }
  };

  const read = (): T => {
    const store = storage();
    if (!store || writeFailed) {
      return memory;
    }

    let raw: string | null;
    try {
      raw = store.getItem(key);
    } catch {
      return memory;
    }

    if (raw !== cache.raw) {
      cache = { raw, value: parseRaw(raw) };
    }

    return cache.value;
  };

  const write = (next: T): void => {
    memory = next;
    try {
      storage()?.setItem(key, JSON.stringify(next));
      writeFailed = false;
    } catch {
      writeFailed = true;
    }

    for (const listener of listeners) {
      listener();
    }
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    // Another tab of the same browser changed it.
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) {
        listener();
      }
    };

    window.addEventListener('storage', onStorage);

    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  };

  const serverValue = () => fallback;

  return {
    read,
    write,
    useValue: () => useSyncExternalStore(subscribe, read, serverValue),
  };
}
