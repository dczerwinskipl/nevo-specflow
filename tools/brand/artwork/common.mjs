// Shared pieces of the communication artwork: the artboard, lockups taken from the logo builder
// (never retyped), text blocks in the communication type scale, and diagram primitives
// (actor badges by shape, arrows). Every colour arrives through the theme roles.
import { el, escapeHtml, style } from '../lib/html.mjs';
import { logoSvg, markGroup } from '../lib/logo.mjs';
import { typeStyle } from '../lib/theme.mjs';

export const variantById = (brand, id) => {
  const variant = brand.logo.variants.find((candidate) => candidate.id === id);
  if (!variant) {
    throw new Error(`brand: unknown logo variant "${id}"`);
  }

  return variant;
};

/** The application entry of brand.json. */
export const application = (brand, id) => {
  const item = brand.applications.items.find((candidate) => candidate.id === id);
  if (!item) {
    throw new Error(`brand: unknown application "${id}"`);
  }

  return item;
};

/** Resolves `{tagline}` in application copy. */
export const copy = (brand, text) => text.replace('{tagline}', brand.identity.tagline.value);

/** A lockup (or the mark) from the logo builder, sized by its mark height, gradient ids unique. */
export function lockup(context, { composition = 'horizontal', variant, markHeight, prefix }) {
  const { brand, product, colours, pair } = context;
  const source = logoSvg({
    brand,
    mark: product.mark,
    colours,
    composition,
    variant: variantById(brand, variant),
    pair,
    title: brand.identity.name.value,
  });
  const [, width, height] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(source);
  const scale = markHeight / product.mark.field.height;

  return source
    .replace(
      / width="[^"]+" height="[^"]+"/,
      ` width="${(Number(width) * scale).toFixed(2)}" height="${(Number(height) * scale).toFixed(2)}"`,
    )
    .replace(/<svg /, '<svg style="display:block" ')
    .replace(/id="nevo-/g, `id="${prefix}-`)
    .replace(/url\(#nevo-/g, `url(#${prefix}-`)
    .replace(/\n$/, '');
}

/** The colour mark alone at a given height, as an inline SVG. */
export function markSvg(context, { height, prefix, appearance = 'brand', fill }) {
  const { brand, product, colours } = context;
  const { width: fieldWidth, height: fieldHeight } = product.mark.field;
  const width = (fieldWidth * height) / fieldHeight;

  return `<svg xmlns="http://www.w3.org/2000/svg" style="display:block" width="${width.toFixed(2)}" height="${height}" viewBox="0 0 ${fieldWidth} ${fieldHeight}">${markGroup(
    { brand, mark: product.mark, colours, appearance, fill, prefix },
  )}</svg>`;
}

/** The artboard: a fixed-size, clipped, positioned root in the theme ground. */
export const artboard = ({ width, height, ground, text }, content) =>
  `<div style="${style({
    position: 'relative',
    width,
    height,
    overflow: 'hidden',
    background: ground,
    color: text,
    'font-family': "Inter, 'Segoe UI', sans-serif",
    'font-feature-settings': "'cv11' 1",
  })}">${content}</div>`;

/** An absolutely positioned block. */
export const at = (x, y, properties, content) =>
  el('div', { position: 'absolute', left: x, top: y, ...properties }, content);

/** Text in a communication type style. */
export const text = (brand, id, colour, content, extra = {}, scale = 1) =>
  el(
    'div',
    { margin: 0, color: colour, ...typeStyle(brand, id, scale), ...extra },
    escapeHtml(content),
  );

/** Actor badges: person = circle, agent = rounded square, gate = diamond (type uses shape). */
export function badge(kind, { size = 14, stroke, fill = 'none', strokeWidth = 1.5 }) {
  const half = size / 2;
  const inset = strokeWidth / 2;
  const shapes = {
    human: `<circle cx="${half}" cy="${half}" r="${half - inset}"/>`,
    agent: `<rect x="${inset}" y="${inset}" width="${size - strokeWidth}" height="${size - strokeWidth}" rx="${size * 0.21}"/>`,
    gate: `<path d="M${half} ${inset}L${size - inset} ${half}L${half} ${size - inset}L${inset} ${half}Z" stroke-linejoin="round"/>`,
  };
  if (!shapes[kind]) {
    throw new Error(`brand: unknown badge "${kind}"`);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="display:block;flex:none" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}">${shapes[kind]}</svg>`;
}

/** A small arrowhead marker for diagram lines. */
export const arrowMarker = (id, colour) =>
  `<marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1.5L8.5 5L1 8.5" fill="none" stroke="${colour}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>`;

/** A Lucide icon (product geometry) as an inline SVG in a stroke colour. */
export function lucideIcon(icon, { size = 24, colour, strokeWidth = 2 }) {
  const body = icon.elements
    .map(
      (element) =>
        `<${element.tag} ${Object.entries(element.attributes)
          .map(([key, value]) => `${key}="${escapeHtml(value)}"`)
          .join(' ')}/>`,
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex:none">${body}</svg>`;
}

/** The lockup variant artwork uses for a theme. */
export function lockupVariant(context, theme) {
  // Light grounds: the accessible variant (a proposal; its final colour is a pending decision).
  return theme === 'dark' ? 'colour-on-dark' : 'colour-on-light-accessible';
}

/**
 * A workflow read from its definition as a chain: the work steps in order (following the first
 * transition to a step not yet visited), the terminal, and the transitions that go back.
 */
export function workflowChain(workflow) {
  const byId = new Map(workflow.steps.map((step) => [step.id, step]));
  const chain = [];
  const seen = new Set();
  let terminal;
  for (let step = byId.get(workflow.entryStep); step && !seen.has(step.id);) {
    seen.add(step.id);
    const forward = step.transitions.find(
      (transition) =>
        transition.result !== 'fail' &&
        !transition.escalate &&
        (transition.to?.startsWith('terminal:') || !seen.has(transition.to)),
    );
    chain.push({ ...step, forward });
    if (forward?.to?.startsWith('terminal:')) {
      terminal = forward.to.slice('terminal:'.length);
      break;
    }

    step = byId.get(forward?.to);
  }

  const index = new Map(chain.map((step, position) => [step.id, position]));
  const returns = chain.flatMap((step) =>
    step.transitions
      .filter(
        (transition) => index.has(transition.to) && index.get(transition.to) <= index.get(step.id),
      )
      .map((transition) => ({ ...transition, from: step.id })),
  );

  return {
    steps: chain,
    terminal,
    returns,
    isGate: (step) => step.transitions.some((t) => t.result),
  };
}
