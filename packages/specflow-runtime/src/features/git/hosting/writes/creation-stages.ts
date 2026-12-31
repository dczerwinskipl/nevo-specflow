import type { ChangeRequestCreationStage } from '@nevo/specflow-contracts/specs';

export type CreationStage = Exclude<ChangeRequestCreationStage, 'unknown'>;

export interface Creation {
  /** Whose branch it is: the id of a Specification, or the name of the branch. */
  readonly of: string;
  /** The client chose it. */
  readonly operationId: string;
  /** Every Specification of the checkout: who reads the stage needs the same access to each. */
  readonly occupants: readonly string[];
}

/**
 * The stage of each creation that runs now, in memory: there is one entry for each request in flight
 * and none after it. Nothing is decided by it, so a restart needs nothing from it.
 */
export function creationStages() {
  const running = new Map<string, { occupants: readonly string[]; stage: CreationStage }>();
  // Parted by what no name of a branch has.
  const keyOf = (of: string, operationId: string) => `${of} ${operationId.toLowerCase()}`;

  return {
    async run<T>(
      { of, operationId, occupants }: Creation,
      action: (enter: (stage: CreationStage) => void) => Promise<T>,
    ): Promise<T> {
      const key = keyOf(of, operationId);
      if (running.has(key)) {
        // The same id again: the stage stays the one of the request that came first.
        return action(() => undefined);
      }

      const entry = { occupants, stage: 'checking' as CreationStage };
      running.set(key, entry);
      try {
        return await action((stage) => {
          entry.stage = stage;
        });
      } finally {
        running.delete(key);
      }
    },
    find: (
      of: string,
      operationId: string,
    ): { readonly occupants: readonly string[]; readonly stage: CreationStage } | undefined =>
      running.get(keyOf(of, operationId)),
  };
}
