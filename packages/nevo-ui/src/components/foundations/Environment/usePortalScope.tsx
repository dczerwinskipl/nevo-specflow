import {
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
import { DEFAULT_THEME, themeNames, type ThemeName } from '../../../design-system/themes';
import { PortalOpenState } from './portalOpenState';

/** Brand inputs and derived roles may also be overridden inline by a consumer. */
export const portalBrandInputs: readonly `--${string}`[] = [
  '--color-brand-primary',
  '--color-action-primary',
  '--color-action-primary-hover',
  '--color-content-on-primary',
  ...themeNames.flatMap(
    (theme) =>
      [
        `--brand-focus-ring-white-${theme}`,
        `--brand-link-${theme}`,
        `--brand-link-hover-${theme}`,
      ] as const,
  ),
];

const derivedBrandVariables = new Set<`--${string}`>([
  '--color-focus-ring',
  '--color-surface-primary',
  '--color-content-link',
  '--color-content-link-hover',
  '--color-progress-fill',
  '--drop-shadow-action-glow',
]);
export const portalBrandVariables = [...portalBrandInputs, ...derivedBrandVariables];

function hasInlineRoleOverride(source: HTMLElement, variable: string): boolean {
  for (let ancestor: HTMLElement | null = source; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.style.getPropertyValue(variable)) {
      return true;
    }

    // These hosts declare the brand derivations anew, rather than inheriting an outer override.
    if (ancestor.matches(':root, [data-nevo-theme], [data-nevo-brand]')) {
      return false;
    }
  }

  return false;
}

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
    // Keep ordinary derivations in CSS so an explicit theme/fill on the panel can recompute them.
    if (derivedBrandVariables.has(variable) && !hasInlineRoleOverride(source, variable)) {
      continue;
    }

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
export function usePortalScope<T extends HTMLElement>(
  forwardedRef?: Ref<T>,
  options: { open?: boolean; forceMount?: boolean } = {},
) {
  const root = useContext(PortalOpenState);
  const active = options.forceMount ? true : (options.open ?? root?.open ?? true);
  // React Aria and Toast own their opening state independently of any enclosing Radix root.
  // An outer prepare must not mark their closed snapshot ready for a later independent open.
  const register = options.open === undefined ? root?.register : undefined;
  const [source, setSource] = useState<HTMLTemplateElement | null>(null);
  const sourceRef = useRef<HTMLTemplateElement | null>(null);
  const [surface, setSurface] = useState<T | null>(null);
  const [snapshot, setSnapshot] = useState<PortalScopeSnapshot | null>(null);
  const [prepared, setPrepared] = useState(false);
  const sourceNode = useCallback((node: HTMLTemplateElement | null) => {
    sourceRef.current = node;
    setSource(node);
  }, []);
  const prepare = useCallback(() => {
    const origin = sourceRef.current?.parentElement;
    if (origin) {
      const next = readPortalScope(origin);
      setSnapshot((previous) => (sameScope(previous, next) ? previous : next));
      setPrepared(true);
    }
  }, []);
  useLayoutEffect(() => register?.(prepare), [register, prepare]);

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

  // Resolve the source before mounting any panel. Reading it after mount can start a control's
  // colour transition from the page brand even when the update itself happens before paint.
  useLayoutEffect(() => {
    if (active) {
      prepare();
    } else if (!active) {
      setPrepared(false);
    }
  }, [source, active, prepare]);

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
    ready: !active || surface !== null || prepared,
    source: <template ref={sourceNode} data-nevo-portal-source="" style={{ display: 'none' }} />,
    ref,
    attributes: {
      'data-nevo-theme': snapshot?.theme,
      'data-nevo-brand': snapshot ? '' : undefined,
    },
    style: snapshot?.style,
  };
}
