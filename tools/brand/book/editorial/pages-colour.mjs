// Colour: the palette as a field of colours behind one slanted edge, the brand gradient as a
// specimen, and text colours with their measured contrast on Paper and on a Night ground that
// runs into the palette at the foot of the page.
import { col, h, page, span } from './kit.mjs';
import { edge, plane } from './planes.mjs';
import { folio } from './style.mjs';

const { width: W, height: H } = page;
/** Where the palette's slanted edge meets the foot of the page. */
const edgeFoot = 760;
const darkTop = 660;
const slant = (y) => edge(edgeFoot, y, H);

/** One palette field between two heights, from `x0` (or the slanted edge) to `x1`. */
function field(kit, id, { top, bottom, x0, x1, text, large = false }) {
  const { hex, name } = kit;
  const left = (y) => (x0 === undefined ? slant(y) : x0);
  const pad = large ? 28 : 18;
  const labelBottom = bottom - pad + 4;
  const labelX = left(labelBottom) + pad;

  return `${plane(
    [
      [left(top), top],
      [x1, top],
      [x1, bottom],
      [left(bottom), bottom],
    ],
    hex(id),
  )}
<div class="abs" style="left:${labelX}px;top:${labelBottom - (large ? 48 : 37)}px;color:${text}">
<p style="font-size:${large ? 22 : 15}px;line-height:${large ? 28 : 20}px;font-weight:600;letter-spacing:-.01em">${h(name(id))}</p>
<p class="num" style="font-size:${large ? 14 : 12}px;line-height:${large ? 20 : 17}px">${hex(id).toUpperCase()}</p>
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

export function colourPage(kit, { number, page: pageNo }) {
  const { hex, brand } = kit;
  const white = hex('paper');
  const ink = hex('ink');
  const ribbon = brand.colour.brand.gradients.find((entry) => entry.id === 'ribbon');
  const stops = [...ribbon.stops].reverse();

  const palette = [
    field(kit, 'nevo-blue', { top: 0, bottom: 360, x1: W + 2, text: white, large: true }),
    field(kit, 'azure', { top: 360, bottom: 540, x1: 1196, text: ink }),
    field(kit, 'cyan', { top: 360, bottom: 540, x0: 1196, x1: W + 2, text: ink }),
    field(kit, 'deep-blue', { top: 540, bottom: darkTop, x1: 1060, text: white }),
    field(kit, 'steel-teal', { top: 540, bottom: darkTop, x0: 1060, x1: 1250, text: white }),
    field(kit, 'teal', { top: 540, bottom: darkTop, x0: 1250, x1: W + 2, text: ink }),
  ].join('');

  // The Night ground runs from the left edge into the palette; Ink is the field beyond its edge.
  const dark = `${plane(
    [
      [-2, darkTop],
      [W + 2, darkTop],
      [W + 2, H + 2],
      [-2, H + 2],
    ],
    'var(--night)',
  )}
${field(kit, 'ink', { top: darkTop, bottom: H, x1: 1196, text: hex('snow') })}
<div class="abs" style="left:1214px;top:${H - 18 - 33}px;color:var(--snow)"><p style="font-size:15px;line-height:20px;font-weight:600;letter-spacing:-.01em">${h(kit.name('night'))}</p><p class="num" style="font-size:12px;line-height:17px">${hex('night').toUpperCase()}</p></div>`;

  const textW = span(6);
  const cell = (textW - 2 * 24) / 3;
  const row = (pairs, bg, top) =>
    pairs.map((fg, index) => sample(kit, fg, bg, col(1) + index * (cell + 24), top, cell)).join('');

  const gradientTop = 328;
  const gradient = `<p class="abs h" style="left:${col(1)}px;top:${gradientTop}px">Gradient</p>
<p class="abs body" style="left:${col(1)}px;top:${gradientTop + 24}px;width:${textW}px">The ribbon of the mark, used as a calm plane and never as a glow.</p>
<div class="abs" style="left:${col(1)}px;top:${gradientTop + 60}px;width:${textW}px;height:40px;background:linear-gradient(90deg,${stops.map((stop) => `${hex(stop.colour)} ${Math.round((1 - stop.offset) * 1000) / 10}%`).join(',')})"></div>
${stops
  .map((stop, index) => {
    const at = (1 - stop.offset) * textW;
    const align = index === 0 ? 'left' : index === stops.length - 1 ? 'right' : 'center';
    const x = align === 'left' ? at : align === 'right' ? at - 120 : at - 60;

    return `<p class="abs small" style="left:${col(1) + x}px;top:${gradientTop + 108}px;width:120px;text-align:${align}"><b style="color:var(--ink);font-weight:600">${h(kit.name(stop.colour))}</b></p>`;
  })
  .join('')}`;

  return `<section class="pg">
${palette}
${dark}
${folio({ number, title: 'Colour' })}
<h2 class="abs title" style="left:${col(1) - 3}px;top:104px">Colour</h2>
<p class="abs lead" style="left:${col(1)}px;top:200px;width:${span(7)}px">Nevo Blue and Cyan give the mark its colour. Grounds and type carry the page; Nevo Blue marks what matters, and on dark grounds its text form is Azure.</p>
${gradient}
<p class="abs h" style="left:${col(1)}px;top:528px">Text on Paper</p>
${row(['ink', 'text-secondary-light', 'nevo-blue'], 'paper', 560)}
<p class="abs h" style="left:${col(1)}px;top:${darkTop + 40}px;color:var(--snow)">Text on Night</p>
<div style="color:var(--snow)">${row(['snow', 'text-secondary-dark', 'azure'], 'night', darkTop + 72)}</div>
<div class="pageno" style="color:var(--fog)">${pageNo}</div>
</section>`;
}
