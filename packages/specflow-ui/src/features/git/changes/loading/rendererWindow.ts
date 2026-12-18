/**
 * How far from the list's viewport an expanded card's diff is rendered (changes-viewer.md,
 * "Progressive mounting"), in viewports of the list's scroll container: a diff mounts once its body
 * comes within {@link ENTER_VIEWPORTS} above or below the viewport and unmounts once it is more than
 * {@link LEAVE_VIEWPORTS} away. The gap between the two keeps a diff from mounting and unmounting
 * at one edge while the reader scrolls back and forth.
 */
export const ENTER_VIEWPORTS = 1;
export const LEAVE_VIEWPORTS = 3;

/**
 * The observers' vertical margin: `viewports` heights of the scroll container, in px. A percentage
 * would be resolved against the container's width, also above and below.
 */
export const windowMargin = (height: number, viewports: number) =>
  `${String(Math.round(height * viewports))}px 0px`;

/** A body's diff while it is rendered, and what it leaves behind when it is not. */
interface Watched {
  readonly onChange: (rendered: boolean) => void;
  rendered: boolean;
  /** The leave observer's last word: the body is within {@link LEAVE_VIEWPORTS}. */
  inside: boolean;
}

/** A rendered diff's height in the layout it was rendered in ({@link diffLayout}). */
interface Height {
  readonly layout: string;
  readonly height: number;
}

/**
 * What the window measured of a list's diffs, by path: their heights and the horizontal scroll
 * positions of the unmounted ones. The viewer keeps it in its tab's state, so a tab shown again
 * sizes its placeholders as they were before the workspace puts its scroll offset back.
 */
export interface RendererGeometry {
  readonly heights: Map<string, Height>;
  readonly scrolls: Map<string, { layout: string; lefts: readonly number[] }>;
}

/**
 * The layout a measurement belongs to: one taken under another commit read (`readKey`), list
 * width (whole px: a sub-pixel difference is the same layout), diff mode or Wrap never sizes a
 * placeholder or scrolls a diff.
 */
export const diffLayout = (readKey: string, width: number, mode: string, wrap: boolean) =>
  `${readKey}:${String(Math.round(width))}:${mode}:${String(wrap)}`;

/**
 * The window of rendered diffs of one list: which expanded cards render their diff, the heights a
 * far card's placeholder keeps, and the horizontal scroll positions a diff gets back when it is
 * rendered again. Without it every diff the reader ever passed stays rendered, each with its own
 * observers, and a resize lays all of them out again (#430).
 *
 * - One `IntersectionObserver` tells a body it came within {@link ENTER_VIEWPORTS}; a second one
 *   follows only the rendered bodies and tells them they went past {@link LEAVE_VIEWPORTS}. Their
 *   margins are the scroll container's height times those; when its height changes both observers
 *   are made again (a margin cannot change) and follow the same bodies.
 * - A body that holds the focus or a part of the selection stays rendered until it no longer does
 *   (checked again on each notice of either observer).
 * - One `ResizeObserver` records each rendered diff's height per layout: a far card keeps that
 *   height, so unmounting its diff moves nothing on the page. A height from another layout (the read,
 *   the width, Wrap or Split changed) is not used: the card falls back to its expected height. A size taken while
 *   the browser still skips the diff's contents (`content-visibility: auto`, the size it was given,
 *   not its own) is not recorded.
 * - A diff's horizontal scroll is given back only in the layout it was taken in.
 *
 * The patch of a far card stays in its query (its card's body is still mounted); unmounting never
 * reads it again. The measurements ({@link RendererGeometry}) can outlive the window: a window
 * made with an earlier one's goes on from them.
 */
export class RendererWindow {
  private enter: IntersectionObserver | undefined;
  private leave: IntersectionObserver | undefined;
  /** Follows the scroll container's height, which the observers' margins are made of. */
  private frame: ResizeObserver | undefined;
  private sizes: ResizeObserver | undefined;
  private readonly watched = new Map<Element, Watched>();
  /** The bodies whose diff is rendered: what {@link release} looks at. */
  private readonly rendered = new Set<Element>();
  private readonly measured = new Map<Element, { path: string; layout: string }>();

  constructor(readonly geometry: RendererGeometry = { heights: new Map(), scrolls: new Map() }) {}

  /** Observes within `root` (the list's scroll container), replacing an earlier root. */
  connect(root: Element): void {
    this.disconnect();
    let height = root.clientHeight;
    this.observe(root, height);
    if (typeof ResizeObserver !== 'undefined') {
      this.frame = new ResizeObserver(() => {
        if (root.clientHeight !== height) {
          height = root.clientHeight;
          this.observe(root, height);
        }
      });
      this.frame.observe(root);
    }
  }

  disconnect(): void {
    this.frame?.disconnect();
    this.frame = undefined;
    this.unobserve();
  }

  /** Makes both observers for a container `height` tall and gives them the watched bodies. */
  private observe(root: Element, height: number): void {
    this.unobserve();
    this.enter = new IntersectionObserver((entries) => this.entered(entries), {
      root,
      rootMargin: windowMargin(height, ENTER_VIEWPORTS),
    });
    this.leave = new IntersectionObserver((entries) => this.left(entries), {
      root,
      rootMargin: windowMargin(height, LEAVE_VIEWPORTS),
    });
    for (const [element, state] of this.watched) {
      this.enter.observe(element);
      if (state.rendered) {
        this.leave.observe(element);
      }
    }
  }

  private unobserve(): void {
    this.enter?.disconnect();
    this.leave?.disconnect();
    this.enter = undefined;
    this.leave = undefined;
  }

  /**
   * Follows a card's body: `onChange(true)` once it comes near, `onChange(false)` once it went far
   * (and holds neither the focus nor the selection). The returned call stops.
   */
  watch(element: Element, onChange: (rendered: boolean) => void): () => void {
    this.watched.set(element, { onChange, rendered: false, inside: true });
    this.enter?.observe(element);

    return () => {
      this.watched.delete(element);
      this.rendered.delete(element);
      this.enter?.unobserve(element);
      this.leave?.unobserve(element);
    };
  }

  /** Records the height of a rendered diff (its root) in `layout`; the returned call stops. */
  measure(element: Element, path: string, layout: string): () => void {
    if (typeof ResizeObserver === 'undefined') {
      return () => undefined;
    }

    this.sizes ??= new ResizeObserver((entries) => {
      for (const entry of entries) {
        const owner = this.measured.get(entry.target);
        const height = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
        if (owner && height > 0 && rendersContents(entry.target)) {
          this.geometry.heights.set(owner.path, { layout: owner.layout, height });
        }
      }
    });
    this.measured.set(element, { path, layout });
    this.sizes.observe(element);

    return () => {
      this.measured.delete(element);
      this.sizes?.unobserve(element);
    };
  }

  /** The height a far card's diff took when it was last rendered in `layout`. */
  heightOf(path: string, layout: string): number | undefined {
    const recorded = this.geometry.heights.get(path);

    return recorded?.layout === layout ? recorded.height : undefined;
  }

  /**
   * The horizontal scroll positions of a diff's scrollers when it was unmounted, taken once; none
   * when it was unmounted in another layout (its lines are laid out differently there).
   */
  takeScroll(path: string, layout: string): readonly number[] | undefined {
    const kept = this.geometry.scrolls.get(path);
    this.geometry.scrolls.delete(path);

    return kept?.layout === layout ? kept.lefts : undefined;
  }

  /** Keeps a diff's horizontal scroll positions for its next render (none: all at the start). */
  keepScroll(path: string, layout: string, lefts: readonly number[]): void {
    if (lefts.some((left) => left > 0)) {
      this.geometry.scrolls.set(path, { layout, lefts });
    } else {
      this.geometry.scrolls.delete(path);
    }
  }

  private entered(entries: readonly IntersectionObserverEntry[]) {
    for (const entry of entries) {
      const state = this.watched.get(entry.target);
      if (state && entry.isIntersecting && !state.rendered) {
        state.rendered = true;
        state.inside = true;
        this.rendered.add(entry.target);
        this.leave?.observe(entry.target);
        state.onChange(true);
      }
    }

    this.release();
  }

  private left(entries: readonly IntersectionObserverEntry[]) {
    for (const entry of entries) {
      const state = this.watched.get(entry.target);
      if (state) {
        state.inside = entry.isIntersecting;
      }
    }

    this.release();
  }

  /** Unmounts every rendered diff that is far and holds neither the focus nor the selection. */
  private release() {
    for (const element of this.rendered) {
      const state = this.watched.get(element);
      if (state && !state.inside && !holdsReader(element)) {
        state.rendered = false;
        this.rendered.delete(element);
        this.leave?.unobserve(element);
        state.onChange(false);
      }
    }
  }
}

/**
 * The browser lays out the diff's own contents: not skipped by `content-visibility: auto`, where
 * its size is the intrinsic size it was given. Where `checkVisibility` does not exist, it does.
 */
function rendersContents(element: Element): boolean {
  const content = element.firstElementChild;
  if (!content || typeof content.checkVisibility !== 'function') {
    return true;
  }

  return content.checkVisibility({ contentVisibilityAuto: true });
}

/** The element holds the focus or a part of the selection: the reader is using it. */
function holdsReader(element: Element): boolean {
  if (element.contains(document.activeElement)) {
    return true;
  }

  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return false;
  }

  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(element)) {
      return true;
    }
  }

  return false;
}
