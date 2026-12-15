/** The launch host explicitly lends its trailing free space to one active decision. */
export function retainStartScrollCapacity(viewport: HTMLElement) {
  const content = viewport.firstElementChild;
  if (!(content instanceof HTMLElement) || !content.hasAttribute('data-start-scroll-content')) {
    return undefined;
  }

  const previous = content.style.minHeight;
  const priority = content.style.getPropertyPriority('min-height');

  return {
    ensure: (position: number) => {
      const maximum = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      const missing = position - maximum;
      if (missing > 0.5) {
        // Reuse measured host slack, then add exactly the missing range. Nothing is hidden or
        // nested in another scroller, and no quota count or future height is predicted.
        const minimum = content.getBoundingClientRect().height + missing;
        content.style.setProperty('min-height', `${minimum}px`, priority);
      }
    },
    release: () => content.style.setProperty('min-height', previous, priority),
  };
}
