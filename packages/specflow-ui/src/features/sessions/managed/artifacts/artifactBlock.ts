import { artifactAddress } from '@nevo/specflow-contracts/sessions';
import type { SessionFeed } from '../feed';
import type { ShownArtifact } from './artifactsPanel';

type Version = Pick<ShownArtifact, 'artifactId' | 'version'>;

/** The answer that shows a version, where it is rendered now. */
const blockOf = (address: string) =>
  document.querySelector<HTMLElement>(`[data-artifact-block="${CSS.escape(address)}"]`);

/** Whether all of it fits between what covers the conversation at the top and the Composer. */
function fitsFreeArea(block: HTMLElement) {
  const scroller = block.closest<HTMLElement>('[data-session-scroller]');
  if (!scroller) {
    return true;
  }

  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(block);
  const covered = [getComputedStyle(scroller).scrollPaddingTop, scrollMarginTop, scrollMarginBottom]
    // `auto` covers nothing.
    .map((length) => parseFloat(length) || 0)
    .reduce((sum, length) => sum + length);

  return block.offsetHeight <= scroller.clientHeight - covered;
}

function bringIntoView(block: HTMLElement) {
  // At once, as to the latest message: a smooth scroll keeps its first target, and closing the
  // panel meanwhile lays the text out again, so the block would stop under the header.
  block.scrollIntoView({
    // One whose height is not known yet grows downwards from its top.
    block: block.ariaBusy !== 'true' && fitsFreeArea(block) ? 'center' : 'start',
  });
  block.focus({ preventScroll: true });
}

const nextPaint = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Waits for the block of an entry that is loaded, or about to be. */
async function rendered(address: string) {
  for (let paint = 0; paint < 30; paint += 1) {
    const block = blockOf(address);
    if (block) {
      return block;
    }

    await nextPaint();
  }

  return undefined;
}

/** The newest messages take the place of an older part of the conversation. */
function newestLoaded(feed: SessionFeed) {
  const { snapshot } = feed.getSnapshot();

  return new Promise<void>((resolve) => {
    const leave = feed.subscribe(() => {
      if (feed.getSnapshot().snapshot !== snapshot) {
        leave();
        resolve();
      }
    });
    feed.latest();
  });
}

/** Nobody waits longer for an answer to appear. */
const SEARCH_MS = 15_000;

/** What the person does meanwhile matters more than the answer they waited for. */
function whenPersonActs(signal: AbortSignal) {
  const acted = new AbortController();
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    window.addEventListener(type, () => acted.abort(), { capture: true, passive: true, signal });
  }

  return acted.signal;
}

/**
 * `missing`: no answer shows the version, or the history could not be read as far as it. `dropped`:
 * the person scrolled, pressed or wrote something before it was found.
 */
export type Revealed = 'shown' | 'missing' | 'dropped';

/**
 * Brings the answer that shows a version into view, reading the history of the conversation back to
 * it when it is not loaded.
 */
export async function revealArtifact(
  feed: SessionFeed,
  { artifactId, version }: Version,
): Promise<Revealed> {
  const address = artifactAddress(artifactId, version);
  const loaded = () =>
    feed.getSnapshot().snapshot?.entries.some(
      // The end of the reference: version 1 is not version 12.
      (entry) => entry.kind === 'answer' && entry.text.text.includes(`(${address})`),
    ) ?? false;

  const search = new AbortController();
  const dropped = whenPersonActs(search.signal);
  const until = performance.now() + SEARCH_MS;
  if (!loaded() && feed.getSnapshot().detached) {
    await Promise.race([
      newestLoaded(feed),
      new Promise((resolve) => setTimeout(resolve, SEARCH_MS)),
    ]);
  }

  while (!loaded() && !dropped.aborted) {
    const { snapshot, historyBusy, historyError } = feed.getSnapshot();
    if (!snapshot?.history.hasOlder || historyError || performance.now() > until) {
      search.abort();

      return 'missing';
    }

    await (historyBusy ? nextPaint() : feed.older());
  }

  const block = dropped.aborted ? undefined : await rendered(address);
  search.abort();
  if (dropped.aborted) {
    return 'dropped';
  }

  if (block) {
    bringIntoView(block);
  }

  return block ? 'shown' : 'missing';
}
