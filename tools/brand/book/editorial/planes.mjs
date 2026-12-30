// Diagonal planes for the "Refined Architectural Diagonal" preview direction. A plane is a flat
// surface of one palette colour or one brand gradient, clipped to a polygon whose slanted edges all
// share one tilt from vertical. The tilt is an artistic direction under review, not a token: it is
// kept here, in the preview generator, and not in brand.json.

/** Tilt of every slanted edge, in degrees from vertical. */
export const tilt = 20;

const run = Math.tan((tilt * Math.PI) / 180);

/**
 * X of a slanted edge at height `y` on a surface `height` tall. The edge leans forward (like "/"):
 * it is at `bottomX` on the bottom edge and moves right as it rises.
 */
export const edge = (bottomX, y, height) => bottomX + (height - y) * run;

/** Horizontal run of a slanted edge over a vertical distance. */
export const runOver = (dy) => dy * run;

/**
 * A plane: an absolutely positioned surface covering its container, clipped to `points`
 * ([x, y] pairs in container px). `fill` is any CSS background (a colour or a gradient).
 */
export function plane(points, fill, { style = '' } = {}) {
  const polygon = points.map(([x, y]) => `${round(x)}px ${round(y)}px`).join(',');

  return `<div class="abs" style="inset:0;background:${fill};clip-path:polygon(${polygon})${style ? `;${style}` : ''}"></div>`;
}

/**
 * The plane to the right of a slanted edge, from the top of the surface to its bottom (or between
 * `top` and `bottom`), out to the right edge. The edge crosses the bottom at `bottomX`.
 */
export function rightOf(bottomX, fill, { width, height, top = 0, bottom = height }) {
  return plane(
    [
      [edge(bottomX, top, height), top],
      [width + 2, top],
      [width + 2, bottom],
      [edge(bottomX, bottom, height), bottom],
    ],
    fill,
  );
}

/** The plane to the left of a slanted edge, out to the left edge of the surface. */
export function leftOf(bottomX, fill, { height, top = 0, bottom = height }) {
  return plane(
    [
      [-2, top],
      [edge(bottomX, top, height), top],
      [edge(bottomX, bottom, height), bottom],
      [-2, bottom],
    ],
    fill,
  );
}

/** A brand gradient fill, Nevo Blue through Azure toward Cyan, at a CSS angle. */
export function ribbonFill(kit, { angle, start = 0, middle = 50, end = 100 }) {
  const { hex } = kit;

  return `linear-gradient(${angle}deg,${hex('nevo-blue')} ${start}%,${hex('azure')} ${middle}%,${hex('cyan')} ${end}%)`;
}

const round = (value) => Math.round(value * 100) / 100;
