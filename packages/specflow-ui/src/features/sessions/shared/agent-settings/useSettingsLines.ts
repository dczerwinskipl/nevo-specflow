import { useLayoutEffect, useRef, useState } from 'react';
import { textMeasurer } from '../../../../shared/text-measure/measureText';

/** One line, or one setting per line with the values at one edge. */
export interface SettingsLines {
  readonly stacked: boolean;
  /** The widest label: where the values start while stacked. */
  readonly labelWidth: number;
}

/** The space between two settings on one line. */
const settingGap = 20;
/** The menu's arrow and its distance from the value. */
const arrowWidth = 22;

/**
 * Settings share one line when all of them fit, otherwise each takes its own: a line that wraps by
 * itself leaves the last setting alone under the others, as if it were something else.
 */
export function settingsLines(
  width: number,
  settings: readonly { label: number; value: number; menu: boolean }[],
): SettingsLines {
  const needed = settings.reduce(
    (sum, setting, index) =>
      sum +
      setting.label +
      setting.value +
      (setting.menu ? arrowWidth : 0) +
      (index > 0 ? settingGap : 0),
    0,
  );

  return {
    stacked: needed > width,
    labelWidth: Math.ceil(Math.max(0, ...settings.map((setting) => setting.label))),
  };
}

/** Measures the settings' own words, so the result never depends on how they are laid out now. */
export function useSettingsLines(revision: string) {
  const root = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<SettingsLines>({ stacked: false, labelWidth: 0 });

  useLayoutEffect(() => {
    const host = root.current;
    if (!host || typeof ResizeObserver === 'undefined' || !textMeasurer(host)) {
      return;
    }

    let active = true;
    const measure = () => {
      const width = host.clientWidth;
      if (!active || width === 0) {
        return;
      }

      const settings = [...host.querySelectorAll<HTMLElement>('[data-agent-setting-text]')].map(
        (text) => {
          const part = (name: string) => {
            const element = text.querySelector<HTMLElement>(`[data-agent-setting-${name}]`);

            return element ? (textMeasurer(element)?.(`${element.textContent} `) ?? 0) : 0;
          };

          return {
            label: part('label'),
            value: part('value'),
            menu: text.closest('button') !== null,
          };
        },
      );
      const next = settingsLines(width, settings);
      setLines((previous) =>
        previous.stacked === next.stacked && previous.labelWidth === next.labelWidth
          ? previous
          : next,
      );
    };

    const observer = new ResizeObserver(measure);
    observer.observe(host);
    void document.fonts?.ready.then(measure);
    measure();

    return () => {
      active = false;
      observer.disconnect();
    };
  }, [revision]);

  return { root, lines };
}
