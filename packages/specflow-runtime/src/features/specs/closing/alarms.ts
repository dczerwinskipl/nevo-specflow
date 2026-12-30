/** A longer wait is checked again meanwhile: the clock can be set, and a timer has a limit. */
const CHECK_AGAIN_MS = 60_000;

/** One look at each id at its own time, by the clock and never before it. */
export function createAlarms(look: (id: string) => void) {
  const alarms = new Map<string, { readonly at: string; timer: NodeJS.Timeout }>();
  let stopped = false;

  function clear(id: string): void {
    clearTimeout(alarms.get(id)?.timer);
    alarms.delete(id);
  }

  function arm(id: string, at: string): void {
    const timer = setTimeout(
      () => {
        if (Date.now() < Date.parse(at)) {
          arm(id, at);
        } else {
          alarms.delete(id);
          look(id);
        }
      },
      Math.min(Date.parse(at) - Date.now(), CHECK_AGAIN_MS),
    ).unref();
    alarms.set(id, { at, timer });
  }

  return {
    /** Replaces the time of `id`; without one, or with one that is over, there is no look. */
    set(id: string, at: string | undefined): void {
      if (alarms.get(id)?.at === at) {
        return;
      }

      clear(id);
      if (!stopped && at !== undefined && Date.parse(at) > Date.now()) {
        arm(id, at);
      }
    },
    stop(): void {
      stopped = true;
      [...alarms.keys()].forEach(clear);
    },
  };
}
