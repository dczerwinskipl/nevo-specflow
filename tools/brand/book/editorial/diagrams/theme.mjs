// Shared drawing helpers for the brand book diagrams. A diagram is one absolutely positioned
// fragment: an SVG layer for lines and shapes, and HTML text blocks on top of it, so labels wrap
// and set like the rest of the book. Colours come from the brand palette through the kit.
import { h } from '../kit.mjs';

let instances = 0;

/**
 * Colours for one ground. `main` is the one meaning Nevo Blue carries in every diagram: the main
 * path. Everything else is ink, slate and line colours.
 */
export function diagramTheme(kit, theme = 'light') {
  const { hex } = kit;
  const dark = theme === 'dark';

  return {
    dark,
    ground: dark ? hex('night') : hex('paper'),
    surface: dark ? hex('night') : hex('paper'),
    quiet: dark ? hex('night-surface') : hex('mist'),
    text: dark ? hex('snow') : hex('ink'),
    muted: dark ? hex('text-secondary-dark') : hex('text-secondary-light'),
    line: dark ? hex('line-dark') : hex('line-light'),
    strong: dark ? hex('line-strong-dark') : hex('line-strong-light'),
    edge: dark ? hex('snow') : hex('ink'),
    main: hex('nevo-blue'),
    mainText: dark ? hex('azure') : hex('nevo-blue'),
    id: `dg${(instances += 1)}`,
  };
}

/** An orthogonal path through `points` with rounded corners of radius `r`. */
export function elbow(points, r = 10) {
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, py] = points[i - 1];
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    const inLen = Math.hypot(x - px, y - py);
    const outLen = Math.hypot(nx - x, ny - y);
    const rr = Math.min(r, inLen / 2, outLen / 2);
    const ax = x - Math.sign(x - px) * rr;
    const ay = y - Math.sign(y - py) * rr;
    const bx = x + Math.sign(nx - x) * rr;
    const by = y + Math.sign(ny - y) * rr;
    d += ` L${ax},${ay} Q${x},${y} ${bx},${by}`;
  }

  const [lx, ly] = points[points.length - 1];

  return `${d} L${lx},${ly}`;
}

/** Arrowhead markers for the colours a diagram uses; ids carry the instance prefix. */
export function markers(t, colours, size = 10) {
  return Object.entries(colours)
    .map(
      ([name, colour]) =>
        `<marker id="${t.id}-${name}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="${size}" markerHeight="${size}" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1,1.2 L9,5 L1,8.8 z" fill="${colour}"/></marker>`,
    )
    .join('');
}

/** A line or path with an optional arrowhead at its end. */
export function stroke(t, d, { colour, width = 1.5, dash, head }) {
  return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="butt" stroke-linejoin="round"${head ? ` marker-end="url(#${t.id}-${head})"` : ''}/>`;
}

/**
 * A text block at (x, y) in fragment px. `html` is trusted markup built here; plain strings go
 * through `text`.
 */
export function block(x, y, width, html, style = '') {
  return `<div style="position:absolute;left:${x}px;top:${y}px;width:${width}px;${style}">${html}</div>`;
}

export const text = (value) => h(value);

/** Safe inner padding around every exported fragment, in fragment px. */
export const PAD = 24;

/**
 * The fragment wrapper: the drawing (`width` × `height`) sits inside `PAD` of safe padding on every
 * side, so the box it returns is `width + 2 * PAD` wide and `height + 2 * PAD` tall. The SVG layer
 * is under the text layer.
 */
export function fragment(t, { width, height, label, svg, html, background = false }) {
  const w = width + 2 * PAD;
  const hgt = height + 2 * PAD;

  return `<div role="img" aria-label="${h(label)}" style="position:relative;width:${w}px;height:${hgt}px;font-family:Inter,sans-serif;color:${t.text};${background ? `background:${t.ground};` : ''}-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1,'ss03' 1;line-height:1.3">
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="position:absolute;left:${PAD}px;top:${PAD}px;overflow:visible" aria-hidden="true">${svg}</svg>
<div aria-hidden="true" style="position:absolute;left:${PAD}px;top:${PAD}px;width:${width}px;height:${height}px">${html}</div>
</div>`;
}
