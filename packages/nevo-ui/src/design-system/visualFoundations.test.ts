import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { actionVariantClasses } from './interactionRecipes';
import { themePalettes } from './themes';

describe('Nevo visual foundations', () => {
  it('defines the compact control scale and deliberate shape hierarchy', async () => {
    const css = await readFile('src/design-system/foundations.css', 'utf8');

    expect(css).toContain('--spacing-control-height-inline: 1.5rem');
    expect(css).toContain('--spacing-control-height-compact: 2rem');
    expect(css).toContain('--spacing-control-height-default: 2.25rem');
    expect(css).toContain('--radius-control-inline: 0.25rem');
    expect(css).toContain('--radius-control: 0.375rem');
    expect(css).toContain('--radius-composite: 0.75rem');
    expect(css).toContain('--radius-surface: 1rem');
    expect(css).toContain('--motion-duration-fast: 120ms');
    expect(css).toContain('--motion-duration-normal: 150ms');
    expect(css).toContain('--motion-duration-workspace-navigation: 300ms');
    expect(css).toContain('--motion-ease-workspace-navigation: ease');
    expect(css).toContain('--motion-ease-standard: cubic-bezier(0.2, 0, 0, 1)');
  });

  it('keeps the colour tokens in the generated theme stylesheet only', async () => {
    const css = await readFile('src/design-system.css', 'utf8');
    const foundations = await readFile('src/design-system/foundations.css', 'utf8');
    const generated = await readFile('src/design-system/tokens.generated.css', 'utf8');

    expect(css + foundations).not.toMatch(/--color-[\w-]+:\s*(?:#|rgba?\()/);
    expect(css).toContain("@import './design-system/tokens.generated.css';");
    expect(generated).toContain(`--color-canvas: ${themePalettes.dark.canvas};`);
    expect(generated).toContain(`--color-canvas: ${themePalettes.light.canvas};`);
  });

  it('gives consumers every token the package styles use, and no component CSS', async () => {
    const theme = await readFile('src/theme.css', 'utf8');
    const imports = [...theme.matchAll(/^@import '([^']+)';$/gm)].map((match) => match[1]);

    expect(imports).toEqual([
      'tailwindcss/theme.css',
      './design-system/tokens.generated.css',
      './design-system/foundations.css',
    ]);
  });

  it('keeps one semantic action hierarchy for labelled and icon-only actions', () => {
    expect(actionVariantClasses).toEqual({
      primary:
        'border-transparent bg-action-primary text-content-on-primary shadow-(--shadow-raised-accent) hover:bg-action-primary-hover active:shadow-(--shadow-pressed) disabled:shadow-none',
      secondary:
        'border-control-edge bg-action-secondary text-content-secondary shadow-(--shadow-raised) hover:border-border-strong hover:bg-action-secondary-hover hover:text-content-primary active:shadow-(--shadow-pressed) disabled:border-border-default disabled:shadow-none',
      ghost:
        'border-transparent bg-transparent text-content-muted hover:bg-surface-hover hover:text-content-primary',
      destructive:
        'border-action-danger/40 bg-transparent text-action-danger hover:border-action-danger/60 hover:bg-action-danger-subtle',
    });
  });
});
