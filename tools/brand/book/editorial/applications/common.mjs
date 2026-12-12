// Shared pieces for the application examples (slides and announcements). Every function returns
// markup with inline styles only, so a piece can be dropped into any page that loads Inter.
// Colours come from the brand palette through the kit; logos are the approved files through
// kit.logo, unmodified and scaled uniformly.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { h } from '../kit.mjs';

export { h };

/** Slanted edges lean about 20° from vertical, as in the rest of the editorial direction. */
export const tilt = 20;
const run = Math.tan((tilt * Math.PI) / 180);
/** Horizontal run of a slanted edge over a vertical distance. */
export const slant = (dy) => dy * run;

const r = (v) => Math.round(v * 100) / 100;

/** The palette the pieces use, read from the brand once per kit. */
export function paletteOf(kit) {
  const x = kit.hex;

  return {
    paper: x('paper'),
    snow: x('snow'),
    mist: x('mist'),
    ink: x('ink'),
    night: x('night'),
    nightSurface: x('night-surface'),
    blue: x('nevo-blue'),
    azure: x('azure'),
    cyan: x('cyan'),
    deep: x('deep-blue'),
    slate: x('text-secondary-light'),
    fog: x('text-secondary-dark'),
    line: x('line-light'),
    lineDark: x('line-dark'),
    azureAA: x('azure-on-light-aa'),
  };
}

/** The brand gradient, Nevo Blue through Azure toward Cyan. */
export const gradient = (c, angle, stops = [0, 55, 110]) =>
  `linear-gradient(${angle}deg,${c.blue} ${stops[0]}%,${c.azure} ${stops[1]}%,${c.cyan} ${stops[2]}%)`;

/** A flat surface clipped to a polygon of [x, y] points, in piece px. */
export const plane = (points, fill) =>
  `<div style="position:absolute;inset:0;background:${fill};clip-path:polygon(${points.map(([x, y]) => `${r(x)}px ${r(y)}px`).join(',')})"></div>`;

/** Absolutely positioned block. */
export const at = (style, html, tag = 'div') =>
  `<${tag} style="position:absolute;margin:0;${style}">${html}</${tag}>`;

/** The outer box of a piece: fixed size, its own ground, Inter, clipped. */
export const frame = ({ width, height, ground, colour }, body) =>
  `<div style="position:relative;width:${width}px;height:${height}px;overflow:hidden;background:${ground};color:${colour};font-family:Inter,ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1,'ss03' 1;text-rendering:geometricPrecision">${body}</div>`;

export const mono = `'SFMono-Regular',Consolas,'Liberation Mono',monospace`;

/**
 * A region of a product screenshot, enlarged by `scale`. `screen` is { uri, width, height } in CSS
 * px (the PNG is captured at device scale 2). `region` is { x, y, w, h } in the same CSS px.
 * `fade` optionally fades the bottom edge into `fadeTo` over that many piece px, for a crop that
 * continues below the frame.
 */
export function crop(
  screen,
  region,
  scale,
  { left, top, radius = 0, shadow = '', fade = 0, fadeTo = '' } = {},
) {
  const w = region.w * scale;
  const hgt = region.h * scale;
  const fadeLayer = fade
    ? `<div style="position:absolute;left:0;right:0;bottom:0;height:${fade}px;background:linear-gradient(180deg,${fadeTo}00,${fadeTo})"></div>`
    : '';

  return `<div style="position:absolute;left:${r(left)}px;top:${r(top)}px;width:${r(w)}px;height:${r(hgt)}px;overflow:hidden;border-radius:${radius}px;${shadow ? `box-shadow:${shadow};` : ''}background:url(${screen.uri}) no-repeat;background-size:${r(screen.width * scale)}px ${r(screen.height * scale)}px;background-position:${r(-region.x * scale)}px ${r(-region.y * scale)}px">${fadeLayer}</div>`;
}

/** Reads a PNG captured at device scale 2 as { uri, width, height } in CSS px. */
export function readScreen(file) {
  const png = readFileSync(path.resolve(file));

  return {
    uri: `data:image/png;base64,${png.toString('base64')}`,
    width: png.readUInt32BE(16) / 2,
    height: png.readUInt32BE(20) / 2,
  };
}

/**
 * The product screens the pieces crop, by name. All three come from the demo app
 * (`nevo-specflow start --demo`), 1440 × 900 at device scale 2, dark theme.
 */
export const screenFiles = {
  /** The Specifications list (/). */
  list: 'specifications-list.png',
  /** The Overview of the UI-1234 Specification (/specs/admission). */
  overview: 'specification-overview-ui-1234.png',
  /** The "Return to the Specification context" Task of UI-1234, in Review. */
  task: 'task-review-ready.png',
};

export function readScreens(dir) {
  return Object.fromEntries(
    Object.entries(screenFiles).map(([key, file]) => [key, readScreen(path.join(dir, file))]),
  );
}
