import { useLayoutEffect, useRef, useState } from 'react';

export interface AgentLimitLayout {
  metadataBelow: boolean;
  captionHeights: Readonly<Record<number, number>>;
}

/** Local, collection-wide tracks: one long caption/reset switches every card, not one value. */
export function useAgentLimitLayout(revision: unknown) {
  const root = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<AgentLimitLayout>({
    metadataBelow: false,
    captionHeights: {},
  });
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }

    let active = true;
    let frame = 0;
    let context: CanvasRenderingContext2D | null | undefined;
    const measure = () => {
      if (!active || element.getBoundingClientRect().width === 0) {
        return;
      }

      context ??= document.createElement('canvas').getContext('2d');

      let allFit = true;
      const heights: Record<number, number> = {};
      element.querySelectorAll<HTMLElement>('[data-agent-limit-caption]').forEach((caption) => {
        const row = caption.parentElement?.parentElement;
        const metadata = row?.querySelector<HTMLElement>('[data-agent-limit-metadata]');
        if (context && row && metadata) {
          const font = getComputedStyle(caption);
          context.font = `${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
          const nameWidth = context.measureText(caption.dataset.agentLimitName ?? '').width;
          const markWidth = caption.querySelector('svg')?.getBoundingClientRect().width ?? 0;
          const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
          allFit &&=
            nameWidth + markWidth + metadata.getBoundingClientRect().width + gap <=
            row.getBoundingClientRect().width;
        }

        const seconds = Number(caption.dataset.agentLimitCaption);
        heights[seconds] = Math.max(heights[seconds] ?? 0, caption.getBoundingClientRect().height);
      });
      setLayout((previous) => {
        const next = { metadataBelow: !allFit, captionHeights: heights };

        return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
      });
    };

    const schedule = () => {
      if (!active) {
        return;
      }

      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };

    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    element
      .querySelectorAll('[data-agent-limit-caption], [data-agent-limit-metadata]')
      .forEach((caption) => observer.observe(caption));
    void document.fonts?.ready.then(schedule);
    measure();

    return () => {
      active = false;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [revision, layout.metadataBelow]);

  return { root, layout };
}
