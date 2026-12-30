/** Everything observed is near the viewport at once: jsdom has no layout. */
export class NearIntersectionObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}

  observe(target: Element) {
    queueMicrotask(() =>
      this.callback(
        [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }

  unobserve() {
    return undefined;
  }

  disconnect() {
    return undefined;
  }
}
