// Applications: four 1920 × 1080 slides, each a different kind with its own composition: a cover,
// a statement, a content slide and a diagram. Slides are drawn at their real size and shown scaled
// on the page; the smallest slide text is chosen so it stays at least 11 px in the book.
import { workflowSteps } from './devices.mjs';
import { col, h, page } from './kit.mjs';
import { edge, plane, ribbonFill, rightOf } from './planes.mjs';
import { folio } from './style.mjs';

/** The statement size: a recommendation for short slide statements, beyond Display. */
export const statementType = { size: 144, lineHeight: 148, weight: 700, tracking: '-0.035em' };

const slide = { width: 1920, height: 1080, margin: 112 };
const S = { width: slide.width, height: slide.height };
/** Smallest text on a slide, in slide px. */
const minText = 42;

/** An artwork of a native size shown at `width` on the page. */
function shown(art, x, y, width, { outline = false } = {}) {
  const scale = width / art.width;
  const height = art.height * scale;

  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;overflow:hidden${outline ? ';box-shadow:0 0 0 1px var(--line)' : ''}"><div style="width:${art.width}px;height:${art.height}px;transform:scale(${scale.toFixed(5)});transform-origin:0 0;position:relative">${art.html}</div></div>`;
}

/** Presentation cover: Night, a deeper plane and the gradient leaving the bottom-right corner. */
function coverSlide(kit) {
  const { logo } = kit;
  const m = slide.margin;

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--night)"></div>
${rightOf(1060, 'var(--night-surface)', S)}
${rightOf(1500, ribbonFill(kit, { angle: 150, start: 60, middle: 94, end: 118 }), S)}
${logo('horizontal-colour-on-dark', { height: 64, className: 'abs', style: `left:${m}px;top:${m}px` })}
<h1 class="abs" style="left:${m - 8}px;top:452px;width:1300px;font-size:128px;line-height:128px;font-weight:600;letter-spacing:-.045em;color:var(--snow)">Workflows<br>you define.</h1>
<p class="abs" style="left:${m}px;bottom:${m}px;font-size:${minText}px;line-height:56px;color:var(--fog)">Product overview · 2026</p>`,
  };
}

/** Statement: the full Nevo Blue ground, one short message, a Deep Blue plane at the right. */
function statementSlide(kit) {
  const { logo } = kit;
  const m = slide.margin;
  const t = statementType;
  const top = 380;

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--blue)"></div>
${plane(
  [
    [edge(1260, top, slide.height), top],
    [slide.width + 2, top],
    [slide.width + 2, slide.height + 2],
    [1260, slide.height + 2],
  ],
  'var(--deep-blue)',
)}
<h1 class="abs" style="left:${m - 8}px;top:236px;width:1400px;font-size:${t.size}px;line-height:${t.lineHeight}px;font-weight:${t.weight};letter-spacing:${t.tracking};color:var(--paper)">The owner<br>decides.</h1>
<p class="abs" style="left:${m}px;top:${236 + 2 * t.lineHeight + 48}px;width:1100px;font-size:${minText + 6}px;line-height:64px;color:var(--paper)">Agents propose options and implement approved work.</p>
${logo('horizontal-mono-white', { height: 56, className: 'abs', style: `left:${m}px;bottom:${m}px` })}`,
  };
}

/** Content: Paper, a headline and three short columns. No planes: content stays quiet. */
function contentSlide() {
  const m = slide.margin;
  const columns = [
    ['The owner', 'Decides what gets built, and when it is done.'],
    ['Agents', 'Propose options with a recommendation and implement approved work.'],
    ['The engine', 'Records where each Specification and Task stands.'],
  ];
  const gap = 64;
  const area = 1560 - m;
  const width = (area - 2 * gap) / 3;

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--paper)"></div>
<p class="abs" style="left:${m}px;top:${m}px;font-size:${minText}px;line-height:56px;font-weight:600;color:var(--blue)">How work is shared</p>
<h1 class="abs" style="left:${m - 4}px;top:${m + 80}px;width:1300px;font-size:88px;line-height:96px;font-weight:700;letter-spacing:-.03em;color:var(--ink)">Three roles, one record.</h1>
${columns
  .map(
    ([title, text], index) =>
      `<div class="abs" style="left:${m + index * (width + gap)}px;top:520px;width:${width}px;border-top:3px solid var(--ink);padding-top:32px"><p style="font-size:52px;line-height:64px;font-weight:600;letter-spacing:-.015em;color:var(--ink)">${h(title)}</p><p style="margin-top:16px;font-size:${minText}px;line-height:58px;color:var(--slate)">${h(text)}</p></div>`,
  )
  .join('')}`,
  };
}

/** Diagram: the Specification workflow as defined, step by step; no planes, the functional register. */
function diagramSlide(kit) {
  const { context } = kit;
  const m = slide.margin;
  const steps = workflowSteps(context, 'specification');
  const perRow = 4;
  const gap = 48;
  const width = (slide.width - 2 * m - (perRow - 1) * gap) / perRow;

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--snow)"></div>
<h1 class="abs" style="left:${m - 4}px;top:${m}px;width:1500px;font-size:72px;line-height:84px;font-weight:700;letter-spacing:-.025em;color:var(--ink)">How a Specification moves</h1>
<p class="abs" style="left:${m}px;top:${m + 104}px;width:1500px;font-size:${minText}px;line-height:56px;color:var(--slate)">Each step is defined in the repository, in this order.</p>
${steps
  .map((step, index) => {
    const row = Math.floor(index / perRow);
    const column = index % perRow;
    const last = index === steps.length - 1;
    const x = m + column * (width + gap);
    const y = 470 + row * 260;

    return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;border-top:4px solid ${last ? 'var(--blue)' : 'var(--ink)'};padding-top:22px">
<p class="num" style="font-size:${minText}px;line-height:52px;font-weight:600;color:${last ? 'var(--blue)' : 'var(--slate)'}">${String(index + 1).padStart(2, '0')}</p>
<p style="margin-top:6px;font-size:${minText + 4}px;line-height:56px;font-weight:600;letter-spacing:-.01em;color:var(--ink)">${h(step)}</p></div>`;
  })
  .join('')}`,
  };
}

export function presentationPage(kit, { number, page: pageNo }) {
  const slideWidth = 504;
  const slideHeight = (slideWidth * 9) / 16;
  const gap = 24;
  const x1 = page.width - page.margin - slideWidth;
  const x0 = x1 - gap - slideWidth;
  const rows = [168, 168 + slideHeight + 48];
  const slides = [
    [coverSlide(kit), 'Cover', 'Night, a deeper plane, the gradient at the corner.', false],
    [
      statementSlide(kit),
      'Statement',
      `Nevo Blue, ${statementType.size} px, one short message.`,
      false,
    ],
    [contentSlide(), 'Content', 'Paper and type only; the grid does the work.', true],
    [diagramSlide(kit), 'Diagram', 'Functional: no planes, the steps as defined.', true],
  ];

  const leftWidth = x0 - gap * 2 - col(1);

  return `<section class="pg">
${folio({ number, title: 'Applications' })}
<h2 class="abs" style="left:${col(1) - 2}px;top:${rows[0] - 8}px;font-size:40px;line-height:44px;font-weight:600;letter-spacing:-.03em">Slides</h2>
<p class="abs" style="left:${col(1)}px;top:${rows[0] + 56}px;width:${leftWidth}px;font-size:16px;line-height:24px">Each kind of slide has its own composition. Planes carry covers and statements; content and diagrams stay quiet.</p>
<ul class="abs list" style="left:${col(1)}px;top:${rows[1]}px;width:${leftWidth}px;border-bottom:1px solid var(--line)">
<li><b>Margin</b><br>64 px at 1920 × 1080, or more.</li>
<li><b>Statement</b><br>${statementType.size} px, for a few words.</li>
<li><b>Smallest text</b><br>${minText} px, readable from the back.</li>
</ul>
${slides
  .map(([art, title, text, outline], index) => {
    const x = index % 2 === 0 ? x0 : x1;
    const y = rows[Math.floor(index / 2)];

    return `${shown(art, x, y, slideWidth, { outline })}<p class="abs small" style="left:${x}px;top:${y + slideHeight + 10}px;width:${slideWidth}px"><b style="color:var(--ink);font-weight:600">${h(title)}</b>&ensp;${h(text)}</p>`;
  })
  .join('\n')}
<div class="pageno">${pageNo}</div>
</section>`;
}
