import type { HostedRepository } from '../port';

/**
 * Runs one action at a time for each `item` of a repository in this process, or throws `busy()`. One
 * Runtime can have projects of several repositories, and these use the same numbers and branch names.
 */
export function oneAtATime(busy: () => Error) {
  const running = new Set<string>();

  return async <T>(
    { host, path }: HostedRepository,
    item: string | number,
    action: () => Promise<T>,
  ): Promise<T> => {
    const key = JSON.stringify([host, path, item]);
    if (running.has(key)) {
      throw busy();
    }

    running.add(key);
    try {
      return await action();
    } finally {
      running.delete(key);
    }
  };
}
