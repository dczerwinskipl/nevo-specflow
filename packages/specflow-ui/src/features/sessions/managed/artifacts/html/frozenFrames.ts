/**
 * Remembers a preview during which the page stopped responding, so that opening the page again does
 * not start it by itself. In Firefox a frame shares the thread of the page: an endless loop in it
 * leaves nothing running that could remove it.
 *
 * A mark in the storage of the browser holds the last moment the page was alive while the frame
 * started. A page that closes, goes to the background or sees the frame running takes the mark away;
 * a frozen one cannot. A page that comes back after standing still, because the person stopped the
 * script, leaves the mark as it is.
 */

const PREFIX = 'nevo-specflow.preview-starting.';
const BEAT_MS = 500;
/** Standing still for this long is a freeze, not a slow moment. */
const FROZEN_MS = 5_000;
/** A younger mark is of another tab that starts the same preview now. */
const ALIVE_MS = 3_000;
/** The first script may leave a loop for a moment after the page reported its size. */
const SETTLED_MS = 3_000;

/** The frames that start in this page now, by their key. */
const starting = new Map<string, number>();
let aliveAt = 0;
let beats: ReturnType<typeof setInterval> | undefined;

/** Without a usable storage nothing is remembered. */
function stored<T>(access: (storage: Storage) => T): T | undefined {
  try {
    return access(window.localStorage);
  } catch {
    return undefined;
  }
}

const mark = (key: string) =>
  stored((storage) => storage.setItem(PREFIX + key, String(Date.now())));
const unmark = (key: string) => stored((storage) => storage.removeItem(PREFIX + key));

function stop() {
  clearInterval(beats);
  beats = undefined;
  starting.clear();
  window.removeEventListener('pagehide', leave);
  document.removeEventListener('visibilitychange', leaveHidden);
}

/** Whether the page has run since the last beat; if not, the marks stay and nothing is watched. */
function alive(): boolean {
  if (performance.now() - aliveAt <= FROZEN_MS) {
    return true;
  }

  stop();

  return false;
}

function beat() {
  if (alive()) {
    aliveAt = performance.now();
    [...starting.keys()].forEach(mark);
  }
}

function leave() {
  if (alive()) {
    [...starting.keys()].forEach(unmark);
    stop();
  }
}

/** A tab in the background gets few beats, and the browser may drop it without a word. */
function leaveHidden() {
  if (document.visibilityState === 'hidden') {
    leave();
  }
}

/** Whether the page stopped responding the last time this preview started. */
export function frozeThePage(key: string): boolean {
  const last = Number(stored((storage) => storage.getItem(PREFIX + key)) ?? NaN);

  return !starting.has(key) && Date.now() - last > ALIVE_MS;
}

export interface StartingFrame {
  /** The preview runs: it is watched for a moment longer. */
  readonly shown: () => void;
  /** The preview is gone, or it failed in a way the page survived. */
  readonly end: () => void;
}

/** Watches a preview from before its first script. */
export function watchStart(key: string): StartingFrame {
  if (document.visibilityState === 'hidden') {
    return { shown: () => undefined, end: () => undefined };
  }

  if (!beats) {
    aliveAt = performance.now();
    beats = setInterval(beat, BEAT_MS);
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', leaveHidden);
  }

  starting.set(key, (starting.get(key) ?? 0) + 1);
  mark(key);
  let settled: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  const end = () => {
    clearTimeout(settled);
    const count = starting.get(key);
    // Nothing to end twice, or after `stop`.
    if (ended || count === undefined || !alive()) {
      return;
    }

    ended = true;
    if (count > 1) {
      starting.set(key, count - 1);

      return;
    }

    starting.delete(key);
    unmark(key);
    if (starting.size === 0) {
      stop();
    }
  };

  return {
    shown: () => {
      settled ??= setTimeout(end, SETTLED_MS);
    },
    end,
  };
}
