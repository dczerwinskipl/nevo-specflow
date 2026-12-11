// Colour: the palette as one bleeding column of fields, a balance bar, and the light and dark
// grounds with their measured contrast.
import { col, h, page } from './kit.mjs';
import { folio, pageNumber } from './style.mjs';

const columnWidth = 600;

function field(kit, id, { x, y, width, height, text, note, large = false }) {
  const { hex, name } = kit;
  const pad = large ? 32 : 20;

  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;background:${hex(id)};color:${text}">
<div class="abs" style="left:${pad}px;bottom:${pad - 4}px;right:${pad}px">
<p style="font-size:${large ? 22 : 15}px;line-height:${large ? 28 : 20}px;font-weight:600;letter-spacing:-.01em">${h(name(id))}</p>
<p class="num" style="font-size:${large ? 14 : 12}px;line-height:${large ? 20 : 17}px;opacity:.82">${hex(id).toUpperCase()}${note ? `&ensp;·&ensp;${h(note)}` : ''}</p>
</div></div>`;
}

function sample(kit, fg, bg, label, { size = 32, colour } = {}) {
  return `<div style="display:flex;align-items:baseline;gap:16px;padding:10px 0;border-top:1px solid ${bg === 'paper' ? 'var(--line)' : 'var(--line-dark)'}">
<span style="width:56px;font-size:${size}px;line-height:36px;font-weight:600;letter-spacing:-.02em;color:${colour ?? kit.hex(fg)}">Aa</span>
<span style="flex:1;font-size:13px;line-height:18px">${h(label)}</span>
<span class="num" style="font-size:13px;line-height:18px;font-weight:600">${kit.ratio(fg, bg)}</span></div>`;
}

export function colourPage(kit, { number, page: pageNo }) {
  const { hex, logo } = kit;
  const x0 = page.width - columnWidth;
  const half = columnWidth / 2;
  const third = columnWidth / 3;
  const white = hex('paper');
  const fields = [
    field(kit, 'nevo-blue', {
      x: x0,
      y: 0,
      width: columnWidth,
      height: 330,
      text: white,
      note: 'Core seed',
      large: true,
    }),
    field(kit, 'azure', { x: x0, y: 330, width: half, height: 180, text: hex('ink') }),
    field(kit, 'cyan', {
      x: x0 + half,
      y: 330,
      width: half,
      height: 180,
      text: hex('ink'),
      note: 'Second seed',
    }),
    field(kit, 'deep-blue', { x: x0, y: 510, width: third, height: 120, text: white }),
    field(kit, 'steel-teal', { x: x0 + third, y: 510, width: third, height: 120, text: white }),
    field(kit, 'teal', { x: x0 + 2 * third, y: 510, width: third, height: 120, text: hex('ink') }),
    field(kit, 'ink', { x: x0, y: 630, width: half, height: 270, text: hex('snow') }),
    field(kit, 'night', { x: x0 + half, y: 630, width: half, height: 270, text: hex('snow') }),
  ].join('');

  const areaWidth = x0 - col(1) - page.margin;
  const balance = [
    ['paper', 48, 'Paper'],
    ['mist', 16, 'Mist'],
    ['ink', 20, 'Ink'],
    ['nevo-blue', 10, 'Nevo Blue'],
    ['azure', 3],
    ['cyan', 3],
  ];
  let offset = 0;
  const segments = balance.map(([id, share, label]) => {
    const width = (areaWidth * share) / 100;
    const entry = { id, width, x: offset, label };
    offset += width;

    return entry;
  });
  const bar = segments
    .map(
      ({ id, width, x }) =>
        `<div class="abs" style="left:${x}px;top:0;width:${width}px;height:56px;background:${hex(id)}${id === 'paper' ? ';box-shadow:inset 0 0 0 1px var(--line)' : ''}"></div>`,
    )
    .join('');
  const barLabels = segments
    .filter(({ label }) => label)
    .map(
      ({ x, label }) =>
        `<p class="abs small" style="left:${x}px;top:68px;color:var(--ink);font-weight:600">${label}</p>`,
    )
    .join('');
  const accentLabel = `<p class="abs small" style="right:0;top:-26px;color:var(--ink);font-weight:600">Azure, Cyan</p>`;

  const panelWidth = (areaWidth - 24) / 2;
  const panelTop = 536;
  const panelHeight = 284;

  return `<section class="pg">
${folio({ number, title: 'Colour' })}
<h2 class="abs title" style="left:${col(1) - 3}px;top:120px">Colour</h2>
<p class="abs lead" style="left:${col(1)}px;top:216px;width:${areaWidth}px">Two seeds, Nevo Blue and Cyan, give the mark its colour. Everywhere else, light or dark grounds and Ink type carry the page; Nevo Blue marks what matters.</p>

<p class="abs h" style="left:${col(1)}px;top:360px">Balance</p>
<p class="abs body" style="left:${col(1)}px;top:384px;width:${areaWidth}px">A typical page, as a guide for the eye rather than a quota.</p>
<div class="abs" style="left:${col(1)}px;top:432px;width:${areaWidth}px;height:56px">${bar}${barLabels}${accentLabel}</div>

<div class="abs" style="left:${col(1)}px;top:${panelTop}px;width:${panelWidth}px;height:${panelHeight}px;box-shadow:inset 0 0 0 1px var(--line);padding:28px 24px 12px">
${logo('horizontal-colour-on-light', { height: 26 })}
<div style="margin-top:36px">
${sample(kit, 'ink', 'paper', 'Ink on Paper')}
${sample(kit, 'text-secondary-light', 'paper', 'Slate on Paper')}
${sample(kit, 'nevo-blue', 'paper', 'Nevo Blue on Paper')}
</div></div>

<div class="abs night" style="left:${col(1) + panelWidth + 24}px;top:${panelTop}px;width:${panelWidth}px;height:${panelHeight}px;background:var(--night);color:var(--snow);padding:28px 24px 12px">
${logo('horizontal-colour-on-dark', { height: 26 })}
<div style="margin-top:36px">
${sample(kit, 'snow', 'night', 'Snow on Night')}
${sample(kit, 'text-secondary-dark', 'night', 'Fog on Night')}
${sample(kit, 'azure', 'night', 'Azure on Night')}
</div></div>

${fields}
${pageNumber(pageNo)}
</section>`;
}
