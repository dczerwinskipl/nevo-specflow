// Visual language: how a surface is composed, how graphics are built from real structure, and
// the icon style. The mark appears only whole, from the logo files.
import { col, h, span } from './kit.mjs';
import { folio, pageNumber } from './style.mjs';

const figureHeight = 234;
const figureTop = 304;

/** A miniature composition: grid margins, one message, the logo small in its corner. */
function compositionFigure(kit, width) {
  const { logo } = kit;
  const w = width;
  const hgt = Math.round((w * 9) / 16);
  const m = Math.round(w / 24);
  const guide = `<div class="abs" style="left:${m}px;top:${m}px;right:${m}px;bottom:${m}px;border:1px dashed rgba(0,175,241,.55)"></div>`;

  return `<div class="abs" style="left:0;top:0;width:${w}px;height:${hgt}px;background:var(--night);overflow:hidden">
${guide}
${logo('horizontal-colour-on-dark', { height: 14, className: 'abs', style: `left:${m + 8}px;top:${m + 8}px` })}
<p class="abs" style="left:${m + 8}px;bottom:${m + 26}px;width:${w * 0.62}px;font-size:27px;line-height:29px;font-weight:600;letter-spacing:-.035em;color:var(--snow)">One message, set large.</p>
<p class="abs" style="left:${m + 8}px;bottom:${m + 8}px;font-size:8px;line-height:10px;color:var(--fog)">Everything else stays quiet.</p>
</div>`;
}

/** A miniature process graphic: real steps as nodes, the main path in Nevo Blue. */
function structureFigure(kit, width) {
  const { hex } = kit;
  const steps = ['Specification', 'Tasks', 'Review', 'Done'];
  const nodeW = 104;
  const nodeH = 40;
  const right = width - nodeW - 132;
  const positions = [
    [0, 0],
    [right, 0],
    [right, 150],
    [0, 150],
  ];
  const line = hex('line-strong-light');
  const blue = hex('nevo-blue');
  const nodes = steps
    .map((step, index) => {
      const [x, y] = positions[index];
      const done = index === 3;
      const main = index < 3;

      return `<rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="10" fill="${index === 0 ? blue : hex('paper')}" stroke="${index === 0 ? blue : done ? line : main ? blue : line}" stroke-width="1.5"${done ? ' stroke-dasharray="4 3"' : ''}/><text x="${x + 14}" y="${y + 25}" font-family="Inter" font-size="13" font-weight="600" fill="${index === 0 ? hex('paper') : hex('ink')}">${h(step)}</text>`;
    })
    .join('');
  const arrow = (id, colour) =>
    `<marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1.5L8.5 5L1 8.5" fill="none" stroke="${colour}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>`;
  const [a, b, c, d] = positions;

  return `<svg class="abs" style="left:0;top:0;overflow:visible" width="${width}" height="${figureHeight}" viewBox="0 0 ${width} ${figureHeight}">
<defs>${arrow('vl-blue', blue)}${arrow('vl-grey', line)}</defs>
<path d="M${a[0] + nodeW + 6} ${a[1] + nodeH / 2}H${b[0] - 6}" stroke="${blue}" stroke-width="2" fill="none" marker-end="url(#vl-blue)"/>
<path d="M${b[0] + nodeW / 2} ${b[1] + nodeH + 6}V${c[1] - 6}" stroke="${blue}" stroke-width="2" fill="none" marker-end="url(#vl-blue)"/>
<path d="M${c[0] - 6} ${c[1] + nodeH / 2}H${d[0] + nodeW + 6}" stroke="${line}" stroke-width="1.5" fill="none" marker-end="url(#vl-grey)"/>
<path d="M${c[0] + nodeW / 2 + 24} ${c[1] - 6}C${c[0] + nodeW / 2 + 24} ${b[1] + nodeH + 40} ${c[0] + nodeW / 2 + 24} ${b[1] + nodeH + 40} ${c[0] + nodeW / 2 + 24} ${b[1] + nodeH + 6}" stroke="${line}" stroke-width="1.5" fill="none" stroke-dasharray="4 3" marker-end="url(#vl-grey)"/>
<text x="${c[0] + nodeW / 2 + 34}" y="${(b[1] + nodeH + c[1]) / 2 + 4}" font-family="Inter" font-size="11" fill="${hex('text-secondary-light')}">changes requested</text>
${nodes}
<rect x="0" y="${figureHeight - 6}" width="14" height="2.5" rx="1" fill="${blue}"/><text x="22" y="${figureHeight - 1}" font-family="Inter" font-size="11" fill="${hex('text-secondary-light')}">Main path</text>
</svg>`;
}

/** The icon style: a row of product icons on the 24 px grid, one in the information colour. */
function iconFigure(kit, width) {
  const { icon, hex } = kit;
  const names = [
    'file-text',
    'list-checks',
    'git-branch',
    'shield-check',
    'flag',
    'clock',
    'send',
    'layers',
  ];
  const cell = (width - 3 * 16) / 4;
  const cells = names
    .map((name, index) => {
      const colour = index === 0 ? hex('nevo-blue') : hex('ink');

      return `<div style="width:${cell}px;height:${(figureHeight - 16) / 2}px;display:flex;align-items:center;justify-content:center;background:${hex('mist')}">${icon(name, { size: 36, colour })}</div>`;
    })
    .join('');

  return `<div class="abs" style="left:0;top:0;width:${width}px;display:flex;flex-wrap:wrap;gap:16px">${cells}</div>`;
}

function columnBlock(x, width, title, figure, points) {
  return `<div class="abs" style="left:${x}px;top:${figureTop}px;width:${width}px;height:${figureHeight}px">${figure}</div>
<div class="abs" style="left:${x}px;top:${figureTop + figureHeight + 44}px;width:${width}px">
<p class="h">${h(title)}</p>
<ul class="list" style="margin-top:12px">${points.map((point) => `<li>${point}</li>`).join('')}</ul>
</div>`;
}

export function visualLanguagePage(kit, { number, page: pageNo }) {
  const width = span(4);

  return `<section class="pg">
${folio({ number, title: 'Visual language' })}
<h2 class="abs title" style="left:${col(1) - 3}px;top:120px;width:${span(6)}px">Visual language</h2>
<p class="abs lead" style="left:${col(7)}px;top:124px;width:${span(6)}px">Calm, flat and exact. Space, type and real structure make the picture; the mark stays whole and appears once.</p>
${columnBlock(col(1), width, 'Composition', compositionFigure(kit, width), [
  'One message per surface, set large.',
  'Left-aligned on a 12-column grid, with a margin of about 1/30 of the width.',
  'Empty space is part of the layout, not left over.',
])}
${columnBlock(col(5), width, 'Graphics from structure', structureFigure(kit, width), [
  'Draw real things: steps, states and relations.',
  'Nevo Blue carries one meaning; a legend names it.',
  'Flat shapes, thin lines, rounded corners, no shadows.',
])}
${columnBlock(col(9), width, 'Icons', iconFigure(kit, width), [
  'Lucide outline icons: 2 px stroke on a 24 px grid.',
  'One colour: the text colour, or Nevo Blue for the same meaning.',
  'Icons support a label; they do not replace it.',
])}
${pageNumber(pageNo)}
</section>`;
}
