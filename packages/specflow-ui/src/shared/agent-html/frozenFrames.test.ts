// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { frozeThePage, watchStart } from './frozenFrames';

const key = 'artifact:a@1';

beforeEach(() => vi.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  localStorage.clear();
  vi.useRealTimers();
});

/** The page stands still: the time goes on and no timer fires. */
const freeze = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** What the next visit finds: the storage, without what this page remembers itself. */
async function nextVisit() {
  vi.resetModules();

  return (await import('./frozenFrames')).frozeThePage(key);
}

it('holds a preview whose start the page did not survive', async () => {
  watchStart(key);
  vi.advanceTimersByTime(1_000);
  freeze(60_000);

  await expect(nextVisit()).resolves.toBe(true);
});

it('still holds it when the person stops the script and then closes the page', async () => {
  const frame = watchStart(key);
  vi.advanceTimersByTime(1_000);
  // jsdom's clock of the page goes with the system's.
  vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 60_000);
  frame.shown();
  frame.end();
  window.dispatchEvent(new Event('pagehide'));
  vi.advanceTimersByTime(10_000);

  await expect(nextVisit()).resolves.toBe(true);
  vi.restoreAllMocks();
});

it.each([
  ['the preview ran', () => vi.advanceTimersByTime(5_000), true],
  ['the page closed or reloaded', () => window.dispatchEvent(new Event('pagehide')), false],
])('starts by itself again when %s', async (_name, leave, shown) => {
  const frame = watchStart(key);
  if (shown) {
    frame.shown();
  }

  leave();
  freeze(60_000);

  await expect(nextVisit()).resolves.toBe(false);
});

it('does not take a start in another tab, or beside it on the page, for a freeze', async () => {
  watchStart(key);
  vi.advanceTimersByTime(1_000);

  expect(frozeThePage(key)).toBe(false);
  await expect(nextVisit()).resolves.toBe(false);
});
