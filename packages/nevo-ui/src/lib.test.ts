import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cn } from './lib';

describe('cn', () => {
  it('lets the consumer override recipe spacing without discarding unrelated sides', () => {
    expect(cn('px-2 pb-2 pt-1', 'pb-1')).toBe('px-2 pt-1 pb-1');
    expect(cn('px-2 pb-2 pt-1', 'p-3')).toBe('p-3');
    expect(cn(['relative', false, { absolute: true }])).toBe('absolute');
  });

  it('keeps Nevo type size independent from colour and font family', () => {
    expect(
      cn('font-sans text-body-sm text-content-muted', 'text-title-sm text-content-primary'),
    ).toBe('font-sans text-title-sm text-content-primary');
    expect(cn('font-sans', 'font-mono font-semibold')).toBe('font-mono font-semibold');
  });

  it('overrides semantic surfaces, borders and themed shadows independently', () => {
    expect(
      cn(
        'border border-control-edge bg-surface-field shadow-(--shadow-recessed)',
        'border-border-strong bg-surface-control shadow-(--shadow-raised)',
      ),
    ).toBe('border border-border-strong bg-surface-control shadow-(--shadow-raised)');
  });

  it('preserves different responsive, interaction and arbitrary-selector states', () => {
    expect(cn('hidden md:flex hover:bg-surface-hover', 'md:grid bg-canvas')).toBe(
      'hidden hover:bg-surface-hover md:grid bg-canvas',
    );
    expect(cn('[&>span]:p-2', '[&>span]:p-1')).toBe('[&>span]:p-1');
    expect(cn('material-dense', 'material-frosted')).toBe('material-dense material-frosted');
  });

  it('recognizes every named geometry and typography token declared by Nevo', () => {
    const css = readFileSync(new URL('./design-system.css', import.meta.url), 'utf8');
    for (const [, namespace, name] of css.matchAll(/--(text|spacing|radius)-([a-z0-9-]+)\s*:/g)) {
      if (name!.includes('--')) {
        continue;
      }

      const prefix = namespace === 'spacing' ? 'h' : namespace === 'radius' ? 'rounded' : 'text';
      const replacement =
        namespace === 'spacing' ? 'h-1' : namespace === 'radius' ? 'rounded-none' : 'text-xs';
      expect(cn(`${prefix}-${name}`, replacement), `${namespace}-${name}`).toBe(replacement);
      if (namespace === 'text') {
        expect(cn(`${prefix}-${name}`, 'text-content-primary')).toBe(
          `${prefix}-${name} text-content-primary`,
        );
      }
    }
  });

  it('recognizes named geometry from consumer themes without another token inventory', () => {
    const token = 'progress-track-compact';
    for (const prefix of ['h', 'w', 'min-h', 'max-w', 'size', 'p', 'm', 'gap', 'gap-x']) {
      expect(cn(`${prefix}-${token}`, `${prefix}-2`)).toBe(`${prefix}-2`);
      expect(cn(`${prefix}-2`, `${prefix}-${token}`)).toBe(`${prefix}-${token}`);
    }

    expect(cn('rounded-product-panel', 'rounded-none')).toBe('rounded-none');
    expect(cn('px-control-padding-default', 'pl-1')).toBe('px-control-padding-default pl-1');
    expect(cn('pl-1', 'px-control-padding-default')).toBe('px-control-padding-default');
  });
});
