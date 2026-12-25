import { isDeepStrictEqual } from 'node:util';

import type { AutomationStore, StoredAutomation } from './store';

export type AutomationRecord = ReturnType<typeof createAutomationRecord>;

/** The changes of the records, one at a time per Specification. */
export function createAutomationRecord(store: AutomationStore) {
  const writes = new Map<string, Promise<unknown>>();

  /**
   * Reads, changes and writes the record of a Specification, one change at a time. The owner's Pause
   * waits only for such a change, never for a start. `change` returns nothing to leave it as it is.
   */
  function update(
    specId: string,
    change: (record: StoredAutomation | undefined) => StoredAutomation | undefined,
  ): Promise<StoredAutomation | undefined> {
    const run = (writes.get(specId) ?? Promise.resolve()).then(async () => {
      const stored = await store.read(specId);
      const changed = change(stored);
      if (changed && !isDeepStrictEqual(changed, stored)) {
        await store.write(changed);
      }

      return changed;
    });
    const tail = run.catch(() => undefined);
    writes.set(specId, tail);
    void tail.then(() => {
      if (writes.get(specId) === tail) {
        writes.delete(specId);
      }
    });

    return run;
  }

  /** `update` of the record a look goes by; nothing once the owner changed it meanwhile. */
  const updateLooked = (
    looked: StoredAutomation,
    change: (record: StoredAutomation) => StoredAutomation,
  ) =>
    update(looked.specId, (record) =>
      record?.state === looked.state && record.revision === looked.revision
        ? change(record)
        : undefined,
    );

  return { update, updateLooked };
}
