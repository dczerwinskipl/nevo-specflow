import { useCallback, useLayoutEffect, useState, type CSSProperties, type Ref } from 'react';
import { DEFAULT_THEME, themeNames, type ThemeName } from '../../../design-system/themes';

/** Brand inputs and derived roles may also be overridden inline by a consumer. */
export const portalBrandVariables: readonly `--${string}`[] = [
  '--color-brand-primary',
  '--color-action-primary',
  '--color-action-primary-hover',
  '--color-content-on-primary',
  '--color-focus-ring',
  '--color-surface-primary',
  '--color-progress-fill',
  '--drop-shadow-action-glow',
  ...themeNames.map((theme) => `--brand-focus-ring-white-${theme}` as const),
];

type ScopeStyle = CSSProperties & Record<`--${string}`, string>;
export interface PortalScopeSnapshot {
  theme: ThemeName;
  style: ScopeStyle;
}

/** The effective environment where an overlay is declared, before it leaves that DOM subtree. */
export function readPortalScope(source: HTMLElement): PortalScopeSnapshot {
  let theme = DEFAULT_THEME;
  for (let ancestor: HTMLElement | null = source; ancestor; ancestor = ancestor.parentElement) {
    const candidate = ancestor.getAttribute('data-nevo-theme');
    const known = themeNames.find((name) => name === candidate);
    if (known) {
      theme = known;
      break;
    }
  }

  const computed = source.ownerDocument.defaultView?.getComputedStyle(source);
  const style: ScopeStyle = {};
  for (const variable of portalBrandVariables) {
    const value = computed?.getPropertyValue(variable).trim();
    if (value) {
      style[variable] = value;
    }
  }

  return { theme, style };
}

function sameScope(previous: PortalScopeSnapshot | null, next: PortalScopeSnapshot) {
  return (
    previous?.theme === next.theme &&
    portalBrandVariables.every((variable) => previous.style[variable] === next.style[variable])
  );
}

/**
 * Copies an overlay's source environment onto its existing portaled surface. The source template
 * has no layout or accessibility footprint and also captures raw DOM theme scopes. Observe only
 * while the surface exists; layout synchronization supplies the scope before its first paint.
 */
export function usePortalScope<T extends HTMLElement>(forwardedRef?: Ref<T>) {
  const [source, setSource] = useState<HTMLTemplateElement | null>(null);
  const [surface, setSurface] = useState<T | null>(null);
  const [snapshot, setSnapshot] = useState<PortalScopeSnapshot | null>(null);

  const ref = useCallback(
    (node: T | null) => {
      setSurface(node);
      if (typeof forwardedRef === 'function') {
        const cleanup = forwardedRef(node);
        if (typeof cleanup === 'function') {
          return () => {
            setSurface(null);
            cleanup();
          };
        }
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  useLayoutEffect(() => {
    const origin = source?.parentElement;
    if (!origin || !surface) {
      return;
    }

    const update = () => {
      const next = readPortalScope(origin);
      setSnapshot((previous) => (sameScope(previous, next) ? previous : next));
    };

    update();
    const observer = new MutationObserver(update);
    for (let ancestor: HTMLElement | null = origin; ancestor; ancestor = ancestor.parentElement) {
      observer.observe(ancestor, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-nevo-theme', 'data-nevo-brand'],
      });
    }

    return () => observer.disconnect();
  }, [source, surface]);

  return {
    source: <template ref={setSource} data-nevo-portal-source="" />,
    ref,
    attributes: {
      'data-nevo-theme': snapshot?.theme,
      'data-nevo-brand': snapshot ? '' : undefined,
    },
    style: snapshot?.style,
  };
}
