/*
 * DISPOSABLE EXPERIMENT (ideas.specflow-ui.liquid-glass-experiment). Not a product setting.
 *
 * Opt-in through the URL, remembered for the tab (sessionStorage):
 *   ?appearance=liquid-glass[&theme=dark|light][&optics=on|off]   enable / adjust
 *   ?appearance=default                                            back to the shipped appearance
 *
 * The optical renderer is adapted from the CRM V13 reference (crm-v13/src/appearance/optics.js):
 * an SVG feGaussianBlur + feDisplacementMap used as a backdrop-filter, with a displacement map
 * generated from each host's real width, height and uniform corner radius. It mounts on the shared
 * clear-material hosts only, regenerates on resize, and cleans up when a host leaves the DOM.
 */

const STORAGE_KEY = 'nevo.experiment.liquid-glass';
const CLEAR_HOSTS = '.mobile-floating-navigation > button, .workspace-floating-pill';
const LENS_READY = 'nevo-x-lens-ready';
const SVG_NS = 'http://www.w3.org/2000/svg';

interface ExperimentState {
  theme: 'dark' | 'light';
  optics: boolean;
}

export interface LiquidGlassExperimentStatus {
  enabled: boolean;
  theme?: 'dark' | 'light';
  opticsRequested?: boolean;
  opticsSupported?: boolean;
  mountedLenses: () => number;
}

function readState(): ExperimentState | null {
  const params = new URLSearchParams(window.location.search);
  const appearance = params.get('appearance');
  if (appearance === 'default') {
    window.sessionStorage.removeItem(STORAGE_KEY);

    return null;
  }

  let stored: Partial<ExperimentState> | null;
  try {
    stored = JSON.parse(
      window.sessionStorage.getItem(STORAGE_KEY) ?? 'null',
    ) as Partial<ExperimentState> | null;
  } catch {
    stored = null;
  }

  if (appearance !== 'liquid-glass' && !stored) {
    return null;
  }

  const theme = params.get('theme') ?? stored?.theme ?? 'dark';
  const optics = params.get('optics') ?? (stored?.optics === false ? 'off' : 'on');
  const state: ExperimentState = {
    theme: theme === 'light' ? 'light' : 'dark',
    optics: optics !== 'off',
  };
  window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));

  return state;
}

export function supportsOpticalMaterial(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    CSS.supports('backdrop-filter', 'url(#nevo-x-lens)') &&
    /Chrom(e|ium)\//.test(navigator.userAgent) &&
    !window.matchMedia('(prefers-reduced-transparency: reduce)').matches
  );
}

function createDefs(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('data-nevo-experiment', 'liquid-glass');
  svg.style.cssText = 'position:fixed;pointer-events:none;overflow:hidden';
  document.body.append(svg);

  return svg;
}

let filterSequence = 0;

function numberProperty(style: CSSStyleDeclaration, name: string, fallback: number): number {
  const raw = style.getPropertyValue(name).trim();
  const value = Number(raw);

  return raw && Number.isFinite(value) ? value : fallback;
}

/** Mounts the lens on one positioned host. Returns its cleanup. */
function mountOpticalMaterial(host: HTMLElement, defs: SVGSVGElement): () => void {
  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.id = `nevo-x-lens-${filterSequence++}`;
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
  const blur = document.createElementNS(SVG_NS, 'feGaussianBlur');
  blur.setAttribute('in', 'SourceGraphic');
  blur.setAttribute('edgeMode', 'duplicate');
  blur.setAttribute('result', 'soft');
  const map = document.createElementNS(SVG_NS, 'feImage');
  map.setAttribute('result', 'map');
  map.setAttribute('preserveAspectRatio', 'none');
  const displacement = document.createElementNS(SVG_NS, 'feDisplacementMap');
  displacement.setAttribute('in', 'soft');
  displacement.setAttribute('in2', 'map');
  displacement.setAttribute('xChannelSelector', 'R');
  displacement.setAttribute('yChannelSelector', 'G');
  filter.append(blur, map, displacement);
  defs.append(filter);

  let previous = '';
  const update = () => {
    const width = Math.round(host.clientWidth);
    const height = Math.round(host.clientHeight);
    if (!width || !height) {
      return;
    }

    const style = getComputedStyle(host);
    const radiusText = style.borderTopLeftRadius;
    const radius = radiusText.endsWith('%')
      ? (Math.min(width, height) * (parseFloat(radiusText) || 0)) / 100
      : parseFloat(radiusText) || 0;
    const band = Math.max(0.01, numberProperty(style, '--material-refraction-band', 8));
    const amplitude = numberProperty(style, '--material-refraction-amplitude', 90);
    const blurRadius = numberProperty(style, '--material-refraction-blur', 10);
    const scale = numberProperty(style, '--material-refraction-scale', 8);
    const key = [width, height, radius, band, amplitude, blurRadius, scale].join(':');
    if (key === previous) {
      return;
    }

    previous = key;

    blur.setAttribute('stdDeviation', String(blurRadius));
    displacement.setAttribute('scale', String(scale));
    for (const element of [filter, map]) {
      element.setAttribute('x', '0');
      element.setAttribute('y', '0');
      element.setAttribute('width', String(width));
      element.setAttribute('height', String(height));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }

    const image = context.createImageData(width, height);
    const r = Math.min(radius, width / 2, height / 2);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const cx = Math.max(r, Math.min(width - r, x + 0.5));
        const cy = Math.max(r, Math.min(height - r, y + 0.5));
        let dx = x + 0.5 - cx;
        let dy = y + 0.5 - cy;
        let length = Math.hypot(dx, dy);
        let depth = r - length;
        if (!length) {
          const distances = [x + 0.5, width - x - 0.5, y + 0.5, height - y - 0.5];
          const edge = distances.indexOf(Math.min(...distances));
          depth = distances[edge] ?? 0;
          if (depth < band) {
            dx = edge === 0 ? -1 : edge === 1 ? 1 : 0;
            dy = edge === 2 ? -1 : edge === 3 ? 1 : 0;
            length = 1;
          }
        }

        const t = Math.max(0, Math.min(1, 1 - depth / band));
        const a = amplitude * t * t * (3 - 2 * t);
        const i = (y * width + x) * 4;
        image.data[i] = 128 - (length ? (dx / length) * a : 0);
        image.data[i + 1] = 128 - (length ? (dy / length) * a : 0);
        image.data[i + 2] = 128;
        image.data[i + 3] = 255;
      }
    }

    context.putImageData(image, 0, 0);
    map.setAttribute('href', canvas.toDataURL());
    host.style.setProperty('--nevo-x-lens-filter', `url(#${filter.id})`);
    host.classList.add(LENS_READY);
  };

  const observer = new ResizeObserver(update);
  observer.observe(host);
  update();

  return () => {
    observer.disconnect();
    filter.remove();
    host.style.removeProperty('--nevo-x-lens-filter');
    host.classList.remove(LENS_READY);
  };
}

function mountOpticalMaterials(): () => number {
  const defs = createDefs();
  const mounted = new Map<HTMLElement, () => void>();

  const sync = () => {
    for (const [host, cleanup] of mounted) {
      if (!host.isConnected) {
        cleanup();
        mounted.delete(host);
      }
    }

    for (const host of document.querySelectorAll<HTMLElement>(CLEAR_HOSTS)) {
      if (!mounted.has(host)) {
        mounted.set(host, mountOpticalMaterial(host, defs));
      }
    }
  };

  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) {
      return;
    }

    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      sync();
    });
  }).observe(document.body, { childList: true, subtree: true });
  sync();

  return () => mounted.size;
}

let status: LiquidGlassExperimentStatus | undefined;

/** Call once before the first render. Does nothing unless the URL or the tab opted in. */
export function installLiquidGlassExperiment(): LiquidGlassExperimentStatus {
  if (status) {
    return status;
  }

  const state = typeof window === 'undefined' ? null : readState();
  if (!state) {
    status = { enabled: false, mountedLenses: () => 0 };

    return status;
  }

  const root = document.documentElement;
  root.dataset.nevoAppearance = 'liquid-glass';
  root.dataset.nevoTheme = state.theme;
  root.dataset.nevoOptics = state.optics ? 'on' : 'off';

  const opticsSupported = supportsOpticalMaterial();
  let mountedLenses = () => 0;
  if (state.optics && opticsSupported) {
    const start = () => {
      mountedLenses = mountOpticalMaterials();
    };

    if (document.body) {
      start();
    } else {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    }
  }

  status = {
    enabled: true,
    theme: state.theme,
    opticsRequested: state.optics,
    opticsSupported,
    mountedLenses: () => mountedLenses(),
  };
  (window as unknown as { __nevoLiquidGlass?: LiquidGlassExperimentStatus }).__nevoLiquidGlass =
    status;

  return status;
}
