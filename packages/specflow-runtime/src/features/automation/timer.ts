/**
 * A change outside this Runtime (the CLI, Git in a terminal, a provider signed in again) and a look
 * that failed announce nothing, so a Specification that waits is looked at again after this time.
 */
const LOOK_AGAIN_MS = 60_000;

/** One timer for every Specification to look at again. */
export function createHoldTimer(look: (specId: string) => void, afterMs = LOOK_AGAIN_MS) {
  const held = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  return {
    /** Whether something holds automation of the Specification, so that it is looked at again. */
    hold(specId: string, holds: boolean): void {
      if (holds) {
        held.add(specId);
      } else {
        held.delete(specId);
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
