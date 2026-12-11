// Applications: four 1920 × 1080 slides, each a different kind with its own composition: a cover,
// a statement, a content slide holding a real product screenshot, and a functional diagram. Slides
// are drawn at their real size and shown scaled on the page; the smallest slide text and the slide
// logos are sized so they stay at least 11 px and 20 px tall in the book.
import { workflowChain } from '../../artwork/common.mjs';
import { col, h, page } from './kit.mjs';
import { plane, rightOf, runOver } from './planes.mjs';
import { folio } from './style.mjs';

/** The statement size: a recommendation for short slide statements, beyond Display. */
export const statementType = { size: 144, lineHeight: 148, weight: 600, tracking: '-0.04em' };

const slide = { width: 1920, height: 1080, margin: 112 };
const S = { width: slide.width, height: slide.height };
/** Smallest text on a slide, in slide px. */
const minText = 42;
/** Logo height on a slide, in slide px. */
const logoHeight = 80;

/** An artwork of a native size shown at `width` on the page. */
function shown(art, x, y, width) {
  const scale = width / art.width;
  const height = art.height * scale;

  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;overflow:hidden"><div style="width:${art.width}px;height:${art.height}px;transform:scale(${scale.toFixed(5)});transform-origin:0 0;position:relative">${art.html}</div></div>`;
}

/**
 * Presentation cover: Paper, with a Nevo Blue plane hanging from the top-left corner. Its lower
 * edge is level and its right edge slanted; the white logo, the variant for Nevo Blue, sits on it.
 */
function coverSlide(kit) {
  const { logo } = kit;
  const m = slide.margin;
  const base = 470;
  const topRight = 1180;

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--paper)"></div>
${plane(
  [
    [-2, -2],
    [topRight, -2],
    [topRight - runOver(base), base],
    [-2, base],
  ],
  'var(--blue)',
)}
${logo('horizontal-mono-white', { height: logoHeight, className: 'abs', style: `left:${m}px;top:${m}px` })}
<h1 class="abs" style="left:${m - 8}px;top:560px;width:1500px;font-size:136px;line-height:136px;font-weight:600;letter-spacing:-.045em;color:var(--ink)">Workflows<br>you define.</h1>
<p class="abs" style="left:${m}px;bottom:${m}px;font-size:${minText}px;line-height:56px;color:var(--slate)">Product overview · 2026</p>`,
  };
}

/** Statement: the full Nevo Blue ground and one short message; nothing else competes. */
function statementSlide(kit) {
  const { logo } = kit;
  const m = slide.margin;
  const t = statementType;

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--blue)"></div>
<h1 class="abs" style="left:${m - 8}px;top:300px;width:1600px;font-size:${t.size}px;line-height:${t.lineHeight}px;font-weight:${t.weight};letter-spacing:${t.tracking};color:var(--paper)">The owner<br>decides.</h1>
<p class="abs" style="left:${m}px;top:${300 + 2 * t.lineHeight + 40}px;width:1500px;font-size:${minText + 6}px;line-height:64px;color:var(--paper)">Agents propose options and implement approved work.</p>
${logo('horizontal-mono-white', { height: logoHeight, className: 'abs', style: `left:${m}px;bottom:${m}px` })}`,
  };
}

/**
 * Content: asymmetric type on Paper; a quiet Mist plane on the slanted edge holds a cropped
 * screenshot of the product, which leaves the slide at the right and the foot.
 */
function contentSlide(kit, screenshot) {
  const m = slide.margin;
  const edgeFoot = 760;
  const shot = { x: 1080, y: 300, scale: 1.12, cropX: 262, cropY: 176 };
  const shotImage = screenshot
    ? `<div class="abs" style="left:${shot.x}px;top:${shot.y}px;right:-2px;bottom:-2px;background:url(${screenshot.uri}) no-repeat;background-size:${screenshot.width * shot.scale}px ${screenshot.height * shot.scale}px;background-position:${-shot.cropX * shot.scale}px ${-shot.cropY * shot.scale}px"></div>`
    : '';

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--paper)"></div>
${rightOf(edgeFoot, 'var(--mist)', S)}
${shotImage}
<p class="abs" style="left:${m}px;top:${m}px;font-size:${minText}px;line-height:56px;font-weight:600;color:var(--blue)">Overview</p>
<h1 class="abs" style="left:${m - 5}px;top:300px;width:880px;font-size:96px;line-height:100px;font-weight:600;letter-spacing:-.035em;color:var(--ink)">See where every Specification stands.</h1>
<p class="abs" style="left:${m}px;top:${300 + 3 * 100 + 56}px;width:620px;font-size:${minText}px;line-height:58px;color:var(--slate)">The current step, the Tasks that are ready, and what finished last.</p>`,
  };
}

/**
 * Diagram: the Specification workflow as defined, in the functional register. Two rows read as one
 * path (the second row runs back right to left); Nevo Blue marks the main path, returns are dashed,
 * the gate is a diamond, the person-only step a circle, and the end state is outlined.
 */
function diagramSlide(kit) {
  const { context, hex } = kit;
  const m = slide.margin;
  const chain = workflowChain(context.product.workflows.specification);
  const steps = [
    ...chain.steps.map((step) => ({
      id: step.id,
      title: step.title,
      gate: chain.isGate(step),
      person: step.executors.length === 1 && step.executors[0] === 'human',
    })),
    { id: 'end', title: 'Completed', end: true },
  ];
  const perRow = 4;
  const gap = 80;
  const width = (slide.width - 2 * m - (perRow - 1) * gap) / perRow;
  const height = 196;
  const rows = [324, 632];
  const place = (index) => {
    const row = Math.floor(index / perRow);
    const column = row === 0 ? index % perRow : perRow - 1 - (index % perRow);

    return { x: m + column * (width + gap), y: rows[row], row, column };
  };

  const indexOf = new Map(steps.map((step, index) => [step.id, index]));
  const blue = hex('nevo-blue');
  const muted = hex('line-strong-light');
  const ink = hex('ink');

  const badge = (step) => {
    if (step.gate) {
      return `<span style="display:inline-block;width:26px;height:26px;margin-left:18px;transform:rotate(45deg);border:4px solid ${ink};vertical-align:2px"></span>`;
    }

    return step.person
      ? `<span style="display:inline-block;width:32px;height:32px;margin-left:16px;border-radius:50%;border:4px solid ${ink};vertical-align:-2px"></span>`
      : '';
  };

  const nodes = steps
    .map((step, index) => {
      const { x, y } = place(index);
      const shape = step.end
        ? `border:4px solid ${ink};border-radius:${height / 2}px;background:transparent`
        : `border:3px solid ${muted};border-radius:12px;background:var(--paper)`;

      return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;${shape};padding:${step.end ? '0 48px' : '28px 32px'};${step.end ? 'display:flex;align-items:center' : ''}">
${step.end ? '' : `<p class="num" style="font-size:${minText}px;line-height:52px;font-weight:500;color:var(--slate)">${String(index + 1).padStart(2, '0')}${badge(step)}</p>`}
<p style="font-size:${minText}px;line-height:54px;font-weight:600;letter-spacing:-.01em;color:var(--ink)">${h(step.title)}</p></div>`;
    })
    .join('');

  // Main path: from each node to the next, level within a row, straight down between rows.
  const main = steps
    .slice(0, -1)
    .map((_, index) => {
      const a = place(index);
      const b = place(index + 1);
      if (a.row === b.row) {
        const y = a.y + height / 2;
        const [x1, x2] = b.x > a.x ? [a.x + width, b.x] : [a.x, b.x + width];

        return `<line x1="${x1 + (x2 > x1 ? 6 : -6)}" y1="${y}" x2="${x2 + (x2 > x1 ? -14 : 14)}" y2="${y}" stroke="${blue}" stroke-width="5" marker-end="url(#d-main)"/>`;
      }

      const x = a.x + width / 2 + 56;

      return `<line x1="${x}" y1="${a.y + height + 6}" x2="${x}" y2="${b.y - 14}" stroke="${blue}" stroke-width="5" marker-end="url(#d-main)"/>`;
    })
    .join('');

  // Returns, as defined: each runs back to the step it names.
  const midGap = (rows[0] + height + rows[1]) / 2;
  const returns = chain.returns
    .filter((entry) => entry.from !== entry.to)
    .map((entry) => {
      const a = place(indexOf.get(entry.from));
      const b = place(indexOf.get(entry.to));
      if (a.column === b.column) {
        const x = a.x + width / 2 - 56;

        return `<line x1="${x}" y1="${a.y - 6}" x2="${x}" y2="${b.y + height + 14}" stroke="${muted}" stroke-width="4" stroke-dasharray="14 12" marker-end="url(#d-return)"/>`;
      }

      const startX = a.x + width / 2;
      const endX = b.x + 48;

      return `<path d="M${startX} ${a.y - 6} V${midGap} H${endX} V${b.y + height + 14}" fill="none" stroke="${muted}" stroke-width="4" stroke-dasharray="14 12" marker-end="url(#d-return)"/>`;
    })
    .join('');

  const marker = (id, colour) =>
    `<marker id="${id}" viewBox="0 0 10 10" refX="2" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${colour}"/></marker>`;

  const legendItem = (glyph, label) =>
    `<span style="display:inline-flex;align-items:center;gap:20px;margin-right:64px">${glyph}<span>${h(label)}</span></span>`;
  const legend = [
    legendItem(
      `<svg width="72" height="12"><line x1="0" y1="6" x2="72" y2="6" stroke="${blue}" stroke-width="5"/></svg>`,
      'Main path',
    ),
    legendItem(
      `<svg width="72" height="12"><line x1="0" y1="6" x2="72" y2="6" stroke="${muted}" stroke-width="4" stroke-dasharray="14 12"/></svg>`,
      'Return',
    ),
    legendItem(
      `<span style="width:26px;height:26px;transform:rotate(45deg);border:4px solid ${ink}"></span>`,
      'Gate',
    ),
    legendItem(
      `<span style="width:32px;height:32px;border-radius:50%;border:4px solid ${ink}"></span>`,
      'Person only',
    ),
    legendItem(
      `<span style="width:72px;height:36px;border-radius:18px;border:4px solid ${ink}"></span>`,
      'End state',
    ),
  ].join('');

  return {
    ...S,
    html: `<div class="abs" style="inset:0;background:var(--mist)"></div>
<h1 class="abs" style="left:${m - 4}px;top:${m - 8}px;width:1600px;font-size:72px;line-height:84px;font-weight:600;letter-spacing:-.03em;color:var(--ink)">How a Specification moves</h1>
<p class="abs" style="left:${m}px;top:${m + 92}px;width:1696px;font-size:${minText}px;line-height:56px;color:var(--slate)">A review or a Task can send the work back to the breakdown.</p>
<svg class="abs" style="left:0;top:0" width="${slide.width}" height="${slide.height}"><defs>${marker('d-main', blue)}${marker('d-return', muted)}</defs>${main}${returns}</svg>
${nodes}
<div class="abs" style="left:${m}px;bottom:${m - 28}px;display:flex;font-size:${minText}px;line-height:56px;color:var(--slate)">${legend}</div>`,
  };
}

export function presentationPage(kit, { number, page: pageNo, screenshot }) {
  const slideWidth = 504;
  const slideHeight = (slideWidth * 9) / 16;
  const gap = 24;
  const x1 = page.width - page.margin - slideWidth;
  const x0 = x1 - gap - slideWidth;
  const rows = [152, 152 + slideHeight + 56];
  const slides = [
    [coverSlide(kit), 'Cover', 'A Nevo Blue plane hangs from the corner.'],
    [statementSlide(kit), 'Statement', `Nevo Blue, ${statementType.size} px, a few words.`],
    [contentSlide(kit, screenshot), 'Content', 'A Mist plane holds a real screen.'],
    [diagramSlide(kit), 'Diagram', 'Functional: no planes, the workflow as defined.'],
  ];
  const leftWidth = x0 - gap * 2 - col(1);

  return `<section class="pg night">
${folio({ number, title: 'Applications' })}
<h2 class="abs" style="left:${col(1) - 2}px;top:${rows[0] - 8}px;font-size:40px;line-height:44px;font-weight:600;letter-spacing:-.03em;color:var(--snow)">Slides</h2>
<p class="abs" style="left:${col(1)}px;top:${rows[0] + 56}px;width:${leftWidth}px;font-size:16px;line-height:24px;color:var(--snow)">Each kind of slide has its own composition. Planes carry covers; statements use the full colour; content and diagrams stay quiet.</p>
<ul class="abs list" style="left:${col(1)}px;top:${rows[1]}px;width:${leftWidth}px;border-bottom:1px solid var(--line-dark)">
<li><b>Margin</b><br>64 px at 1920 × 1080, or more.</li>
<li><b>Statement</b><br>${statementType.size} px, for a few words.</li>
<li><b>Smallest text</b><br>${minText} px, readable from the back.</li>
</ul>
${slides
  .map(([art, title, text], index) => {
    const x = index % 2 === 0 ? x0 : x1;
    const y = rows[Math.floor(index / 2)];

    return `${shown(art, x, y, slideWidth)}<p class="abs small" style="left:${x}px;top:${y + slideHeight + 12}px;width:${slideWidth}px"><b style="color:var(--snow);font-weight:600">${h(title)}</b>&ensp;${h(text)}</p>`;
  })
  .join('\n')}
<div class="pageno">${pageNo}</div>
</section>`;
}
