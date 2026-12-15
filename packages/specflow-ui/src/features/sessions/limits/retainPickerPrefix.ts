interface Region {
  element: HTMLElement;
  maximum: number;
  previousMinimum: string;
  minimumPriority: string;
}

/** A bounded budget of real preceding reading geometry, never predicted quota rows. */
export function retainPickerPrefix(
  root: HTMLElement,
  initialDecision: HTMLElement,
  viewport: HTMLElement,
) {
  let decision = initialDecision;
  const regions: Region[] = [];
  const rememberRegions = () => {
    for (const element of root.querySelectorAll<HTMLElement>('[data-choice-summary]')) {
      if (
        element.contains(decision) ||
        !(element.compareDocumentPosition(decision) & Node.DOCUMENT_POSITION_FOLLOWING) ||
        regions.some((region) => region.element === element)
      ) {
        continue;
      }

      regions.push({
        element,
        maximum: 0,
        previousMinimum: element.style.minHeight,
        minimumPriority: element.style.getPropertyPriority('min-height'),
      });
    }
  };

  rememberRegions();
  const offset = () => decision.getBoundingClientRect().top - root.getBoundingClientRect().top;
  let budget = offset();
  const update = () => {
    const readerPosition = viewport.scrollTop;
    // Read current truthful content without the owned floors; this entire update precedes paint.
    for (const region of regions) {
      const { element } = region;
      if (!element.isConnected) {
        continue;
      }

      element.style.setProperty('min-height', region.previousMinimum, region.minimumPriority);
      const natural = element.getBoundingClientRect().height;
      region.maximum = Math.max(region.maximum, natural);
    }

    budget = Math.max(budget, offset());
    for (const region of regions) {
      if (!region.element.isConnected) {
        continue;
      }

      const natural = region.element.getBoundingClientRect().height;
      if (natural > 0) {
        region.element.style.setProperty('min-height', `${natural}px`, region.minimumPriority);
      }
    }

    // Retain only the real preceding loss; no summary can exceed its actual observed maximum.
    for (const region of [...regions].reverse()) {
      const remaining = budget - offset();
      if (remaining <= 0.5) {
        break;
      }

      const { element } = region;
      if (!element.isConnected) {
        continue;
      }

      const natural = element.getBoundingClientRect().height;
      const extra = Math.min(remaining, Math.max(0, region.maximum - natural));
      if (extra > 0) {
        element.style.setProperty('min-height', `${natural + extra}px`, region.minimumPriority);
      }
    }

    viewport.scrollTop = readerPosition;
  };

  update();

  return {
    update,
    retarget: (next: HTMLElement) => {
      decision = next;
      rememberRegions();
      budget = offset();
      update();
    },
    release: () => {
      for (const region of regions) {
        region.element.style.setProperty(
          'min-height',
          region.previousMinimum,
          region.minimumPriority,
        );
      }
    },
  };
}
