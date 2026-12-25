/** How many history entries keep a value; the oldest is forgotten first. */
const limit = 200;

/**
 * A value for each history entry of this browser tab (a scroll position, what was open), so Back
 * and Forward find a place as it was left, also after leaving the screen. Nothing is persisted.
 */
export function createEntryMemory<T>() {
  const values = new Map<string, T>();

  return {
    get: (entry: string) => values.get(entry),
    set(entry: string, value: T) {
      // Re-inserted, so the order is the order of the latest use.
      values.delete(entry);
      values.set(entry, value);
      if (values.size > limit) {
        const oldest = values.keys().next().value;
        if (oldest !== undefined) {
          values.delete(oldest);
        }
      }
    },
  };
}
