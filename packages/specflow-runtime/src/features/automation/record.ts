import { isDeepStrictEqual } from 'node:util';

import type { AutomationStandingChanged } from './events';
import {
  DAMAGED,
  type AutomationRecordRead,
  type AutomationStore,
  type StoredAutomation,
} from './store';

export type AutomationRecord = ReturnType<typeof createAutomationRecord>;

/** The changes of the records, one at a time per Specification. */
export function createAutomationRecord(
  store: AutomationStore,
  onStandingChanged?: (event: AutomationStandingChanged) => void,
) {
  const writes = new Map<string, Promise<unknown>>();

  /**
   * Reads, changes and writes the record of a Specification, one change at a time. The owner's Pause
   * waits only for such a change, never for a start. `change` returns nothing to leave it as it is, and
   * is not asked when the file cannot be read now: it is never replaced unread. Only the owner's change
   * makes a record where there is none or a damaged one, of which it keeps a copy.
   */
  function set<Changed extends StoredAutomation | undefined>(
    specId: string,
    change: (record: AutomationRecordRead) => Changed,
  ): Promise<Changed> {
    const run = (writes.get(specId) ?? Promise.resolve()).then(async () => {
      const stored = await store.read(specId);
      const changed = change(stored);
      if (changed && !isDeepStrictEqual(changed, stored)) {
        if (stored === DAMAGED) {
          await store.keepDamaged(specId);
        }

        await store.write(changed);
        const previousNumber =
          stored !== undefined && stored !== DAMAGED ? stored.standing?.number : undefined;
        if (changed.standing !== undefined && changed.standing.number !== previousNumber) {
          onStandingChanged?.({ specId: changed.specId, number: changed.standing.number });
        }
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

  /** `set` for what automation notes itself: only in a record that is there. */
  const update = (
    specId: string,
    change: (record: StoredAutomation) => StoredAutomation | undefined,
  ) =>
    set(specId, (record) =>
      record === undefined || record === DAMAGED ? undefined : change(record),
    );

  /** `update` of the record a look goes by; nothing once the owner changed it meanwhile. */
  const updateLooked = (
    looked: StoredAutomation,
    change: (record: StoredAutomation) => StoredAutomation,
  ) =>
    update(looked.specId, (record) =>
      record.state === looked.state && record.revision === looked.revision
        ? change(record)
        : undefined,
    );

  return { set, update, updateLooked };
}
