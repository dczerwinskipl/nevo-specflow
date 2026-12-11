// Colour: the palette as one bleeding column of fields, a balance bar, and the light and dark
// grounds with their text colours and measured contrast.
import { col, h, page } from './kit.mjs';
import { folio, pageNumber } from './style.mjs';

const columnWidth = 600;

function field(kit, id, { x, y, width, height, text, large = false, divider }) {
  const { hex, name } = kit;
  const pad = large ? 32 : 20;

  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;background:${hex(id)};color:${text}${divider ? `;box-shadow:inset 1px 0 0 ${divider}` : ''}">
<div class="abs" style="left:${pad}px;bottom:${pad - 4}px;right:${pad}px">
<p style="font-size:${large ? 22 : 15}px;line-height:${large ? 28 : 20}px;font-weight:600;letter-spacing:-.01em">${h(name(id))}</p>
<p class="num" style="font-size:${large ? 14 : 12}px;line-height:${large ? 20 : 17}px">${hex(id).toUpperCase()}</p>
</div></div>`;
}

/** A text colour on a ground: the sample, its name and hex, and the measured ratio. */
function sample(kit, fg, bg) {
  const { hex, name } = kit;
  const dark = bg !== 'paper';

  return `<div style="display:flex;align-items:center;gap:16px;padding:9px 0;border-top:1px solid ${dark ? 'var(--line-dark)' : 'var(--line)'}">
<span style="width:52px;font-size:30px;line-height:36px;font-weight:600;letter-spacing:-.02em;color:${hex(fg)}">Aa</span>
<span style="flex:1;font-size:13px;line-height:17px"><b style="font-weight:600">${h(name(fg).replace(/ text$/, ''))}</b><br><span class="num" style="color:${dark ? 'var(--fog)' : 'var(--slate)'}">${hex(fg).toUpperCase()}</span></span>
<span class="num" style="font-size:13px;line-height:18px;font-weight:600">${kit.ratio(fg, bg)}</span></div>`;
}

export function colourPage(kit, { number, page: pageNo }) {
  const { hex, name, logo } = kit;
  const x0 = page.width - columnWidth;
  const half = columnWidth / 2;
  const third = columnWidth / 3;
  const white = hex('paper');
  const fields = [
    field(kit, 'nevo-blue', {
      x: x0,
      y: 0,
      width: columnWidth,
      height: 380,
      text: white,
      large: true,
    }),
    field(kit, 'azure', { x: x0, y: 380, width: half, height: 210, text: hex('ink') }),
    field(kit, 'cyan', { x: x0 + half, y: 380, width: half, height: 210, text: hex('ink') }),
    field(kit, 'deep-blue', { x: x0, y: 590, width: third, height: 150, text: white }),
    field(kit, 'steel-teal', { x: x0 + third, y: 590, width: third, height: 150, text: white }),
    field(kit, 'teal', { x: x0 + 2 * third, y: 590, width: third, height: 150, text: hex('ink') }),
    field(kit, 'ink', { x: x0, y: 740, width: half, height: 160, text: hex('snow') }),
    field(kit, 'night', {
      x: x0 + half,
      y: 740,
      width: half,
      height: 160,
      text: hex('snow'),
      divider: hex('line-strong-dark'),
    }),
  ].join('');

  const areaWidth = x0 - col(1) - page.margin;
  const balance = [
    ['paper', 50],
    ['mist', 18],
    ['ink', 22],
    ['nevo-blue', 10],
  ];
  let offset = 0;
  const segments = balance.map(([id, share]) => {
    const width = (areaWidth * share) / 100;
    const entry = { id, width, x: offset };
    offset += width;

    return entry;
  });
  const bar = segments
    .map(
      ({ id, width, x }) =>
        `<div class="abs" style="left:${x}px;top:0;width:${width}px;height:48px;background:${hex(id)}${id === 'paper' ? ';box-shadow:inset 0 0 0 1px var(--line)' : ''}"></div><p class="abs small" style="left:${x}px;top:58px;width:${width - 8}px"><b style="color:var(--ink);font-weight:600">${h(name(id))}</b><br><span class="num">${hex(id).toUpperCase()}</span></p>`,
    )
    .join('');

  const panelWidth = (areaWidth - 24) / 2;
  const panelTop = 552;
  const panelHeight = 276;

  return `<section class="pg">
${folio({ number, title: 'Colour' })}
<h2 class="abs title" style="left:${col(1) - 3}px;top:120px">Colour</h2>
<p class="abs lead" style="left:${col(1)}px;top:216px;width:${areaWidth}px">Nevo Blue and Cyan give the mark its colour. Grounds and type carry the page; Nevo Blue marks what matters, and on dark grounds its text form is Azure.</p>

<p class="abs h" style="left:${col(1)}px;top:352px">Balance</p>
<p class="abs body" style="left:${col(1)}px;top:376px;width:${areaWidth}px">A typical page, as a guide for the eye rather than a quota. Azure and Cyan appear in the mark and as small accents.</p>
<div class="abs" style="left:${col(1)}px;top:428px;width:${areaWidth}px;height:48px">${bar}</div>

<div class="abs" style="left:${col(1)}px;top:${panelTop}px;width:${panelWidth}px;height:${panelHeight}px;box-shadow:inset 0 0 0 1px var(--line);padding:24px 24px 10px">
${logo('horizontal-colour-on-light-accessible', { height: 24 })}
<div style="margin-top:28px">
${sample(kit, 'ink', 'paper')}
${sample(kit, 'text-secondary-light', 'paper')}
${sample(kit, 'nevo-blue', 'paper')}
</div></div>

<div class="abs" style="left:${col(1) + panelWidth + 24}px;top:${panelTop}px;width:${panelWidth}px;height:${panelHeight}px;background:var(--night);color:var(--snow);padding:24px 24px 10px">
${logo('horizontal-colour-on-dark', { height: 24 })}
<div style="margin-top:28px">
${sample(kit, 'snow', 'night')}
${sample(kit, 'text-secondary-dark', 'night')}
${sample(kit, 'azure', 'night')}
</div></div>

${fields}
${pageNumber(pageNo)}
</section>`;
}
