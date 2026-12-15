import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { themePalettes, type ThemeName } from '@nevo/ui';
import { describe, expect, it } from 'vitest';

import { CrmExample, crmEnvironmentPrimary, crmIdentity } from './CrmExample';

describe('CrmExample', () => {
  it('composes the customer table and responsive workspace without bespoke controls', () => {
    const html = renderToStaticMarkup(<CrmExample width={1280} />);

    expect(html).toContain('Northstar Labs');
    expect(html).toContain('Search customers');
    expect(html).toContain('New customer');
    expect(html).toContain('lucide-users');
    expect(html).toContain('w-content-xwide');
  });

  it('scopes its brand on the shell and keeps its own darker action colour', () => {
    const html = renderToStaticMarkup(<CrmExample width={1280} />);

    expect(html).toContain('data-nevo-brand=""');
    expect(html).toContain(`--color-brand-primary:${crmEnvironmentPrimary}`);
    // The example's inline override replaces the derived action fill on the same element.
    expect(html).toContain(
      `--color-action-primary:color-mix(in oklab, ${crmIdentity.coreColor}, black 24%)`,
    );
    // Ambient light belongs to the theme's appearance, not to the brand.
    expect(html).not.toContain('--background-image');
    // The focus ring follows the action through the design system; links vary by theme in CSS.
    expect(html).not.toContain('--color-focus-ring');
    expect(html).not.toContain('--color-content-link');
    expect(html).toContain('crm-shell');
  });

  it.each(['dark', 'light'] as const)(
    'keeps its %s link colours at 4.5:1 on the canvas and the workspace',
    (theme: ThemeName) => {
      const css = readFileSync(new URL('./CrmExample.css', import.meta.url), 'utf8');
      const block = css.slice(
        css.indexOf(theme === 'light' ? "[data-nevo-theme='light']" : '.crm-shell'),
      );
      const link = /--color-content-link:\s*(#[\da-f]{6})/i.exec(block)![1]!;
      for (const background of [
        themePalettes[theme].canvas,
        themePalettes[theme]['workspace-material'],
      ]) {
        expect(contrast(link, background), `${link} on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
  const [r, g, b] = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [
    number,
    number,
  ];

  return (light + 0.05) / (dark + 0.05);
}

describe('CrmExample identity', () => {
  it('derives the environment seed from the example identity', () => {
    expect(crmEnvironmentPrimary).toBe(crmIdentity.coreColor);
  });
});
