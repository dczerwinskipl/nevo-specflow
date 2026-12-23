import { useLayoutEffect, useRef, useState } from 'react';
import { textMeasurer } from '../../../../shared/text-measure/measureText';
import { useMessage } from '../../../../i18n/message';
import { agentStatusLabels } from '../diagnostics/agentStatus';
import {
  agentIdentityBudget,
  agentPickerFit,
  agentStatusBudget,
  type AgentPickerLayout,
} from './agentPickerFit';
export type { AgentPickerLayout } from './agentPickerFit';

/** Local content fit: a dialog and a wide Create form use the same presentation owner. */
export function useAgentPickerLayout(
  revision: unknown,
  demo: boolean,
  sideBySide: boolean,
  dense: boolean,
) {
  const text = useMessage();
  const root = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<AgentPickerLayout>({
    beside: false,
    row: false,
    identityWidth: 0,
    statusWidth: 0,
    columns: 1,
    metadataBelow: false,
    dense,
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
    const statusLabels = agentStatusLabels(demo, text);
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
      let statusWidth = 0;
      for (const header of element.querySelectorAll<HTMLElement>('[data-choice-header]')) {
        const parts = [...header.querySelectorAll<HTMLElement>('[id]')];
        const identity = parts[0]?.parentElement;
        const icon = header.firstElementChild?.getBoundingClientRect().width ?? 0;
        const logoGap = Number.parseFloat(getComputedStyle(header).columnGap) || 0;
        const statusGap = identity
          ? Number.parseFloat(getComputedStyle(identity).columnGap) || 0
          : 0;
        const status = parts[1];
        // Consume each measurement immediately: the shared canvas also measures the larger name.
        const statusLabelWidths = status
          ? statusLabels.map((label) => textMeasurer(status)?.(label) ?? 0)
          : [];
        const glyphWidth =
          element
            .querySelector<HTMLElement>('[data-agent-status-glyph-measure]')
            ?.getBoundingClientRect().width ?? 0;
        const glyphGap = status ? Number.parseFloat(getComputedStyle(status).columnGap) || 0 : 0;
        if (status) {
          statusWidth = Math.max(
            statusWidth,
            agentStatusBudget({
              statusLabelWidths,
              statusGlyphWidth: glyphWidth,
              statusGlyphGap: glyphGap,
            }),
          );
        }

        identityWidth = Math.max(
          identityWidth,
          agentIdentityBudget({
            logoWidth: icon,
            logoGap,
            nameWidth: parts[0] ? intrinsicText(parts[0]) : 0,
            nameStatusGap: status ? statusGap : 0,
            statusLabelWidths,
            statusGlyphWidth: status ? glyphWidth : 0,
            statusGlyphGap: glyphGap,
          }),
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
      const cards = element.querySelectorAll<HTMLElement>('[data-choice-card]');
      const group = cards[0]?.parentElement;
      const next = agentPickerFit({
        sideBySide,
        dense,
        width: element.getBoundingClientRect().width,
        inset,
        cardCount: cards.length,
        cardGap: group ? Number.parseFloat(getComputedStyle(group).columnGap) || 0 : 0,
        identityWidth,
        statusWidth,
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
  }, [revision, demo, sideBySide, dense, text]);

  return { root, layout };
}
