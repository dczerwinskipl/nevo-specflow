/**
 * A change outside this Runtime (the CLI, Git in a terminal, a provider signed in again) and a look
 * that failed announce nothing, so what waits is looked at again after this time.
 */
const LOOK_AGAIN_MS = 60_000;

/** One timer for everything to look at again, by id; it runs only while something waits. */
export function createHoldTimer(look: (id: string) => void, afterMs = LOOK_AGAIN_MS) {
  const held = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  return {
    /** Whether something holds `id`, so that it is looked at again. */
    hold(id: string, holds: boolean): void {
      if (holds) {
        held.add(id);
      } else {
        held.delete(id);
      }

      if (held.size === 0 || stopped) {
        clearTimeout(timer);
        timer = undefined;
      } else {
        timer ??= setTimeout(() => {
          timer = undefined;
          const again = [...held];
          held.clear();
          again.forEach(look);
        }, afterMs).unref();
      }
    },
    stop(): void {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
