// Colour: the palette as fields behind one slanted edge (the darks at the top, the ribbon gradient
// as a plane, then the blues and teals), the light grounds as swatches, and text colours with
// their measured contrast on Paper and on a Night plane bounded by the same slant.
import { col, h, page, span } from './kit.mjs';
import { edge, plane } from './planes.mjs';
import { folio } from './style.mjs';

const { width: W, height: H } = page;
/** Where the palette's slanted edge meets the foot of the page. */
const edgeFoot = 760;
/** Paper between neighbouring fields. */
const seam = 2;
/** Paper between the Night plane and the palette, measured along the page. */
const gutter = 48;
const nightTop = 700;
const slant = (y) => edge(edgeFoot, y, H);

/** One palette field between two heights, from `x0` (or the slanted edge) to `x1`. */
function field(kit, id, { top, bottom, x0, x1 = W + 2, text, large = false, fill, label }) {
  const { hex, name } = kit;
  const half = seam / 2;
  const t = top === 0 ? -2 : top + half;
  const b = bottom === H ? H + 2 : bottom - half;
  const left = (y) => (x0 === undefined ? slant(y) : x0 + half);
  const right = x1 >= W ? x1 : x1 - half;
  const pad = large ? 28 : 18;
  const labelBottom = bottom - pad + 4;
  const labelX = left(labelBottom) + pad;

  return `${plane(
    [
      [left(t), t],
      [right, t],
      [right, b],
      [left(b), b],
    ],
    fill ?? hex(id),
  )}
<div class="abs" style="left:${labelX}px;top:${labelBottom - (large ? 48 : 37)}px;color:${text}">
<p style="font-size:${large ? 22 : 15}px;line-height:${large ? 28 : 20}px;font-weight:600;letter-spacing:-.01em">${h(label?.title ?? name(id))}</p>
<p class="num" style="font-size:${large ? 14 : 12}px;line-height:${large ? 20 : 17}px">${h(label?.detail ?? hex(id).toUpperCase())}</p>
</div>`;
}

/** A text colour on a ground: the sample, its name and hex, and the measured ratio. */
function sample(kit, fg, bg, x, top, width) {
  const { hex, name } = kit;
  const dark = bg !== 'paper';

  return `<div class="abs" style="left:${x}px;top:${top}px;width:${width}px;display:flex;align-items:center;gap:14px;padding-top:12px;border-top:1px solid ${dark ? 'var(--line-dark)' : 'var(--line)'}">
<span style="font-size:36px;line-height:40px;font-weight:600;letter-spacing:-.02em;color:${hex(fg)}">Aa</span>
<span style="flex:1;font-size:13px;line-height:17px"><b style="font-weight:600">${h(name(fg).replace(/ text$/, ''))}</b><br><span class="num" style="color:${dark ? 'var(--fog)' : 'var(--slate)'}">${hex(fg).toUpperCase()}</span></span>
<span class="num" style="font-size:13px;line-height:18px;font-weight:600">${kit.ratio(fg, bg)}</span></div>`;
}

/** A light ground as a swatch with a hairline, its name and hex below. */
function ground(kit, id, x, top, width) {
  const { hex, name } = kit;

  return `<div class="abs" style="left:${x}px;top:${top}px;width:${width}px;height:72px;background:${hex(id)};box-shadow:inset 0 0 0 1px var(--line)"></div>
<p class="abs small" style="left:${x}px;top:${top + 84}px"><b style="color:var(--ink);font-weight:600">${h(name(id))}</b><br><span class="num">${hex(id).toUpperCase()}</span></p>`;
}

export function colourPage(kit, { number, page: pageNo }) {
  const { hex, brand } = kit;
  const white = hex('paper');
  const ink = hex('ink');
  const snow = hex('snow');
  const ribbon = brand.colour.brand.gradients.find((entry) => entry.id === 'ribbon');
  const stops = [...ribbon.stops].reverse();
  const ribbonCss = `linear-gradient(90deg,${stops
    .map((stop) => {
      // Across the visible width of the field: from its slanted edge to the right of the page.
      const from = slant(300);
      const at = from + (1 - stop.offset) * (W - from);

      return `${hex(stop.colour)} ${Math.round((at / W) * 1000) / 10}%`;
    })
    .join(',')})`;

  const palette = [
    field(kit, 'ink', { top: 0, bottom: 140, x1: 1186, text: snow }),
    field(kit, 'night-surface', { top: 0, bottom: 140, x0: 1186, x1: 1314, text: snow }),
    field(kit, 'night', { top: 0, bottom: 140, x0: 1314, text: snow }),
    field(kit, 'nevo-blue', {
      top: 140,
      bottom: 300,
      text: white,
      fill: ribbonCss,
      label: {
        title: ribbon.name,
        detail: stops.map((stop) => kit.name(stop.colour)).join(' → '),
      },
    }),
    field(kit, 'nevo-blue', { top: 300, bottom: 540, text: white, large: true }),
    field(kit, 'azure', { top: 540, bottom: 700, x1: 1196, text: ink }),
    field(kit, 'cyan', { top: 540, bottom: 700, x0: 1196, text: ink }),
    field(kit, 'deep-blue', { top: 700, bottom: H, x1: 1060, text: white }),
    field(kit, 'steel-teal', { top: 700, bottom: H, x0: 1060, x1: 1250, text: white }),
    field(kit, 'teal', { top: 700, bottom: H, x0: 1250, text: ink }),
  ].join('');

  // The Night ground leaves the page at the left and the foot; its right edge keeps the slant.
  const night = plane(
    [
      [-2, nightTop],
      [slant(nightTop) - gutter, nightTop],
      [slant(H) - gutter, H + 2],
      [-2, H + 2],
    ],
    'var(--night)',
  );

  const textW = span(6);
  const cell = (textW - 2 * 24) / 3;
  const across = (index) => col(1) + index * (cell + 24);
  const row = (pairs, bg, top) =>
    pairs.map((fg, index) => sample(kit, fg, bg, across(index), top, cell)).join('');

  return `<section class="pg">
${palette}
${night}
${folio({ number, title: 'Colour' })}
<h2 class="abs title" style="left:${col(1) - 3}px;top:104px">Colour</h2>
<p class="abs lead" style="left:${col(1)}px;top:200px;width:${textW}px">The brand gradient is taken from the ribbon of the mark: Nevo Blue, Azure and Cyan. Most pages are light (Paper, Snow or Mist). Ink, Night, Deep Blue and Nevo Blue are full backgrounds for dark pages.</p>
<p class="abs h" style="left:${col(1)}px;top:360px">Light backgrounds</p>
${['paper', 'snow', 'mist'].map((id, index) => ground(kit, id, across(index), 392, cell)).join('')}
<p class="abs h" style="left:${col(1)}px;top:556px">Text on Paper</p>
${row(['ink', 'text-secondary-light', 'nevo-blue'], 'paper', 588)}
<p class="abs h" style="left:${col(1)}px;top:${nightTop + 32}px;color:var(--snow)">Text on Night</p>
<div style="color:var(--snow)">${row(['snow', 'text-secondary-dark', 'azure'], 'night', nightTop + 60)}</div>
<p class="abs small" style="left:${col(1)}px;top:${nightTop + 132}px;width:${textW - 70}px;margin-left:70px;color:var(--fog)">Ink works like Night. On Deep Blue, use Snow; Azure is for large text only. On Nevo Blue, use white: Azure fails and Snow is for large text only.</p>
<div class="pageno" style="color:var(--fog)">${pageNo}</div>
</section>`;
}
