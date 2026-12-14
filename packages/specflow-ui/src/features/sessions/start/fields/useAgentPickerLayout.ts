import { useLayoutEffect, useRef, useState } from 'react';
import { textMeasurer } from '../../../../shared/text-measure/measureText';
import { agentPickerFit, type AgentPickerLayout } from './agentPickerFit';
export type { AgentPickerLayout } from './agentPickerFit';

/** Local content fit: a dialog and a wide Create form use the same presentation owner. */
export function useAgentPickerLayout(revision: unknown) {
  const root = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<AgentPickerLayout>({
    row: false,
    identityWidth: 0,
    columns: 1,
    metadataBelow: false,
  });

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }

    if (!textMeasurer(element)) {
      return;
    }

    let active = true;
    let frame = 0;
    const intrinsicText = (node: HTMLElement) => {
      return textMeasurer(node)?.(node.textContent ?? '') ?? 0;
    };

    const measure = () => {
      if (!active || element.getBoundingClientRect().width === 0) {
        return;
      }

      const label = element.querySelector<HTMLElement>('[data-choice-card] > label');
      if (!label) {
        return;
      }

      const labelStyle = getComputedStyle(label);
      const inset =
        Number.parseFloat(labelStyle.paddingLeft) + Number.parseFloat(labelStyle.paddingRight);
      const identityGap = Number.parseFloat(labelStyle.columnGap) || 0;
      let identityWidth = 0;
      for (const header of element.querySelectorAll<HTMLElement>('[data-choice-header]')) {
        const parts = [...header.querySelectorAll<HTMLElement>('[id]')];
        const identity = parts[0]?.parentElement;
        const icon = header.firstElementChild?.getBoundingClientRect().width ?? 0;
        const logoGap = Number.parseFloat(getComputedStyle(header).columnGap) || 0;
        const statusGap = identity
          ? Number.parseFloat(getComputedStyle(identity).columnGap) || 0
          : 0;
        const status = parts[1];
        const glyphWidth = status
          ? Math.max(0, status.getBoundingClientRect().width - intrinsicText(status))
          : 0;
        const textWidth = parts.reduce((total, part) => total + intrinsicText(part), 0);
        identityWidth = Math.max(
          identityWidth,
          icon + logoGap + textWidth + glyphWidth + (status ? statusGap : 0),
        );
      }

      let captionWidth = 0;
      let metadataWidth = 0;
      let captionGap = 0;
      let quotaCount = 0;
      for (const grid of element.querySelectorAll<HTMLElement>('[data-agent-limit-grid]')) {
        quotaCount = Math.max(quotaCount, Number(grid.dataset.agentLimitCount));
      }

      for (const row of element.querySelectorAll<HTMLElement>('[data-agent-limit-duration]')) {
        const caption = row.querySelector<HTMLElement>('[data-agent-limit-name]');
        const stale = row.querySelector<HTMLElement>('[data-agent-limit-stale]');
        const reset = row.querySelector<HTMLElement>('[data-agent-limit-reset]');
        const percent = row.querySelector<HTMLElement>('[data-agent-limit-percent]');
        if (caption) {
          captionWidth = Math.max(
            captionWidth,
            intrinsicText(caption) + (stale ? stale.getBoundingClientRect().width + 6 : 0),
          );
        }

        metadataWidth = Math.max(
          metadataWidth,
          (reset?.getBoundingClientRect().width ?? 0) +
            (percent?.getBoundingClientRect().width ?? 0) +
            (reset ? 8 : 0),
        );
        const heading = row.firstElementChild;
        if (heading) {
          captionGap = Math.max(
            captionGap,
            Number.parseFloat(getComputedStyle(heading).columnGap) || 0,
          );
        }
      }

      const grid = element.querySelector<HTMLElement>('[data-agent-limit-grid]');
      const quotaGap = grid ? Number.parseFloat(getComputedStyle(grid).columnGap) || 0 : 0;
      // The accepted quota comparison keeps a bar measure of at least 10rem, or its real metadata
      // when longer. This is measured in the component; no viewport breakpoint decides its layout.
      const barMeasure =
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 10;
      const available = element.getBoundingClientRect().width - inset;
      const next = agentPickerFit({
        available,
        identityWidth,
        identityGap,
        barMeasure,
        quotaCount,
        quotaGap,
        captionWidth,
        metadataWidth,
        captionGap,
      });
      setLayout((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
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
      .querySelectorAll(
        '[data-choice-header], [data-agent-limit-grid], [data-agent-limit-name], [data-agent-limit-stale], [data-agent-limit-reset], [data-agent-limit-percent]',
      )
      .forEach((node) => observer.observe(node));
    void document.fonts?.ready.then(schedule);
    measure();

    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [revision]);

  return { root, layout };
}
