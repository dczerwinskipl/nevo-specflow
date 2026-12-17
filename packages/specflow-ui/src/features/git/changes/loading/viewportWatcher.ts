/**
 * Tells a card once when it comes within the list's viewport or one viewport below it: one
 * `IntersectionObserver` for the whole list, each card unobserved after its one notice. Cards may
 * register before the scroll container is known; they are observed once it is.
 */
export class ViewportWatcher {
  private observer: IntersectionObserver | undefined;
  private readonly waiting = new Map<Element, () => void>();

  /** Observes within `root`, replacing an earlier root. */
  connect(root: Element): void {
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((entries) => this.notice(entries), {
      root,
      rootMargin: '0px 0px 100% 0px',
    });
    for (const element of this.waiting.keys()) {
      this.observer.observe(element);
    }
  }

  disconnect(): void {
    this.observer?.disconnect();
    this.observer = undefined;
  }

  /** Calls `onNear` once, when `element` comes near; the returned call stops watching. */
  watch(element: Element, onNear: () => void): () => void {
    this.waiting.set(element, onNear);
    this.observer?.observe(element);

    return () => this.forget(element);
  }

  private notice(entries: readonly IntersectionObserverEntry[]) {
    for (const entry of entries) {
      const onNear = entry.isIntersecting ? this.waiting.get(entry.target) : undefined;
      if (onNear) {
        this.forget(entry.target);
        onNear();
      }
    }
  }

  private forget(element: Element) {
    this.waiting.delete(element);
    this.observer?.unobserve(element);
  }
}
