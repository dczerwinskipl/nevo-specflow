// "Bands and folds": the visual motif derived from the mark, as SVG fragments. Upright rounded
// bands (radius = the mark's band radius ratio), one diagonal ribbon that connects two band
// columns, and the fold shadow on the band ends the ribbon covers (the mark's fold opacities).
// Colours come in as hex values resolved from brand.json; geometry ratios come from the mark.

const round = (value) => Math.round(value * 100) / 100;

/** A closed polygon with every corner rounded by `radius` (quadratic corners). */
export function roundedPolygon(points, radius) {
  const count = points.length;
  const parts = [];
  for (let index = 0; index < count; index += 1) {
    const previous = points[(index + count - 1) % count];
    const current = points[index];
    const next = points[(index + 1) % count];
    const toward = (target) => {
      const dx = target[0] - current[0];
      const dy = target[1] - current[1];
      const length = Math.hypot(dx, dy);
      const cut = Math.min(radius, length / 2);

      return [current[0] + (dx / length) * cut, current[1] + (dy / length) * cut];
    };

    const start = toward(previous);
    const end = toward(next);
    parts.push(
      `${index === 0 ? 'M' : 'L'}${round(start[0])} ${round(start[1])}Q${round(current[0])} ${round(current[1])} ${round(end[0])} ${round(end[1])}`,
    );
  }

  return `${parts.join('')}Z`;
}

/** The ratio of corner radius to band width, measured from the mark. */
export const radiusRatio = (mark) => mark.bandRadius / mark.bandWidth;

export function linearGradient(id, [x1, y1, x2, y2], stops) {
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}">${stops
    .map(
      ([offset, colour, opacity]) =>
        `<stop offset="${offset}" stop-color="${colour}"${opacity === undefined ? '' : ` stop-opacity="${opacity}"`}/>`,
    )
    .join('')}</linearGradient>`;
}

/** The ribbon gradient stops from brand.json, as [offset, hex]. */
export function ribbonStops(brand, colours) {
  return brand.colour.brand.gradients
    .find((gradient) => gradient.id === 'ribbon')
    .stops.map((stop) => [stop.offset, colours.hex(stop.colour)]);
}

/**
 * A row of upright bands and an optional ribbon.
 *
 * bands: [{ x, y, height, fill }] (all `width` wide); ribbon: { from, to, thickness } connects
 * the top of band `from` to the bottom of band `to` (indexes), covering both columns; the covered
 * ends get the fold shadow (`shadow`: true, false, or 'to' for the landing end only). `ribbonFill` is a hex or 'gradient' (the one gradient moment).
 */
export function bandsAndRibbon({
  prefix,
  brand,
  colours,
  mark,
  width,
  bands,
  ribbon,
  ribbonFill = 'gradient',
  shadow = true,
}) {
  const radius = radiusRatio(mark) * width;
  const defs = [];
  const shapes = [];
  const night = colours.hex('night');
  const covered = new Map();
  if (ribbon) {
    // `shadow: 'to'` keeps the fold only where the ribbon lands.
    if (shadow !== 'to') {
      covered.set(ribbon.from, 'top');
    }

    covered.set(ribbon.to, 'bottom');
  }

  bands.forEach((band, index) => {
    shapes.push(
      `<rect x="${round(band.x)}" y="${round(band.y)}" width="${round(width)}" height="${round(band.height)}" rx="${round(radius)}" fill="${band.fill}"/>`,
    );
    const end = covered.get(index);
    if (shadow && end) {
      const id = `${prefix}-fold-${index}`;
      const opacity = end === 'top' ? mark.foldShadowOpacity.left : mark.foldShadowOpacity.right;
      const stops =
        end === 'top'
          ? [
              [0, night, opacity],
              [0.5, night, 0],
              [1, night, 0],
            ]
          : [
              [0, night, 0],
              [0.5, night, 0],
              [1, night, opacity],
            ];
      defs.push(linearGradient(id, [0, band.y, 0, band.y + band.height], stops));
      shapes.push(
        `<rect x="${round(band.x)}" y="${round(band.y)}" width="${round(width)}" height="${round(band.height)}" rx="${round(radius)}" fill="url(#${id})"/>`,
      );
    }
  });

  if (ribbon) {
    const start = bands[ribbon.from];
    const finish = bands[ribbon.to];
    const left = Math.min(start.x, finish.x);
    const right = Math.max(start.x, finish.x) + width;
    const forward = finish.x > start.x;
    const topY = start.y;
    const bottomY = finish.y + finish.height;
    // Vertical thickness that gives the ribbon a perpendicular width of one band, as in the mark.
    let t = ribbon.thickness ?? width;
    if (ribbon.thickness === undefined) {
      for (let step = 0; step < 8; step += 1) {
        t = width * Math.hypot(1, (bottomY - topY - t) / (right - left));
      }
    }

    const points = forward
      ? [
          [left, topY],
          [right, bottomY - t],
          [right, bottomY],
          [left, topY + t],
        ]
      : [
          [right, topY],
          [right, topY + t],
          [left, bottomY],
          [left, bottomY - t],
        ];
    let fill = ribbonFill;
    if (ribbonFill === 'gradient') {
      const id = `${prefix}-ribbon`;
      // Cyan at the far (lower) end, Nevo Blue at the start, as in the mark.
      const from = forward ? [right, bottomY] : [left, bottomY];
      defs.push(
        linearGradient(id, [...from, forward ? left : right, topY], ribbonStops(brand, colours)),
      );
      fill = `url(#${id})`;
    }

    shapes.push(`<path d="${roundedPolygon(points, radius)}" fill="${fill}"/>`);
  }

  return `${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${shapes.join('')}`;
}

/** A standalone SVG element (absolutely positioned by the caller's style string). */
export const svg = (width, height, body, css = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${round(width)}" height="${round(height)}" viewBox="0 0 ${round(width)} ${round(height)}"${css ? ` style="${css}"` : ''}>${body}</svg>`;
