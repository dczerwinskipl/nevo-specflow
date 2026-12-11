// Visual language: how a surface is composed, how diagrams are drawn from real structure, the
// icon style, and a second page with the candidate devices proposed for the owner's decision.
import { workflowChain } from '../../artwork/common.mjs';
import { clause, stateRail, workflowSteps } from './devices.mjs';
import { col, h, span } from './kit.mjs';
import { statementSlide } from './pages-applications.mjs';
import { folio, pageNumber } from './style.mjs';

const figureHeight = 234;
const figureTop = 312;

/** A real slide from the Applications chapter, shown small. */
function compositionFigure(kit, width) {
  const art = statementSlide(kit, { thumbnail: true });
  const scale = width / art.width;

  return `<div class="abs" style="left:0;top:0;width:${width}px;height:${art.height * scale}px;overflow:hidden"><div style="position:relative;width:${art.width}px;height:${art.height}px;transform:scale(${scale.toFixed(5)});transform-origin:0 0">${art.html}</div></div>`;
}

/** The Task workflow as read from its definition: main path in Nevo Blue, the return in grey. */
function diagramFigure(kit, width) {
  const { hex, context } = kit;
  const chain = workflowChain(context.product.workflows.task);
  const labels = [...chain.steps.map((step) => step.title), 'Completed'];
  const back = chain.returns[0];
  const nodeW = 116;
  const nodeH = 44;
  const gap = (width - nodeW * labels.length) / (labels.length - 1);
  const y = 56;
  const xs = labels.map((_, index) => index * (nodeW + gap));
  const strong = hex('line-strong-light');
  const blue = hex('nevo-blue');
  const ink = hex('ink');
  const slate = hex('text-secondary-light');
  const arrow = (id, colour) =>
    `<marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1.5L8.5 5L1 8.5" fill="none" stroke="${colour}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>`;
  const nodes = labels
    .map((label, index) => {
      const end = index === labels.length - 1;

      return `<rect x="${xs[index] + 0.75}" y="${y}" width="${nodeW - 1.5}" height="${nodeH}" rx="12" fill="${hex('paper')}" stroke="${end ? ink : strong}" stroke-width="1.5"/>${end ? `<rect x="${xs[index] + 4.75}" y="${y + 4}" width="${nodeW - 9.5}" height="${nodeH - 8}" rx="8" fill="none" stroke="${ink}" stroke-width="1"/>` : ''}<text x="${xs[index] + nodeW / 2}" y="${y + 27}" text-anchor="middle" font-family="Inter" font-size="14" font-weight="600" fill="${ink}">${h(label)}</text>`;
    })
    .join('');
  const forward = labels
    .slice(1)
    .map(
      (_, index) =>
        `<path d="M${xs[index] + nodeW + 4} ${y + nodeH / 2}H${xs[index + 1] - 5}" stroke="${blue}" stroke-width="2" fill="none" marker-end="url(#vl-blue)"/>`,
    )
    .join('');
  const from = xs[1] + nodeW / 2;
  const to = xs[0] + nodeW / 2;
  const bottom = y + nodeH;

  return `<svg class="abs" style="left:0;top:0;overflow:visible" width="${width}" height="${figureHeight}" viewBox="0 0 ${width} ${figureHeight}">
<defs>${arrow('vl-blue', blue)}${arrow('vl-grey', strong)}</defs>
${forward}
<path d="M${from} ${bottom + 5}V${bottom + 44}H${to}V${bottom + 6}" stroke="${strong}" stroke-width="1.5" fill="none" stroke-dasharray="4 4" marker-end="url(#vl-grey)"/>
<text x="${(from + to) / 2}" y="${bottom + 66}" text-anchor="middle" font-family="Inter" font-size="13" fill="${slate}">${h(back.label)}</text>
${nodes}
<rect x="0" y="${figureHeight - 9}" width="18" height="2" fill="${blue}"/><text x="26" y="${figureHeight - 4}" font-family="Inter" font-size="13" fill="${slate}">Main path</text>
<text x="${width}" y="${figureHeight - 4}" text-anchor="end" font-family="Inter" font-size="13" fill="${slate}">Task workflow, as defined</text>
</svg>`;
}

/** Icons beside their labels, as they are used. */
function iconFigure(kit, width) {
  const { icon, hex } = kit;
  const rows = [
    ['file-text', 'Specification'],
    ['list-checks', 'Tasks'],
    ['git-branch', 'Branch'],
    ['shield-check', 'Review passed'],
    ['clock', 'Waiting for Tasks'],
  ];

  return `<div class="abs" style="left:0;top:0;width:${width}px">${rows
    .map(
      ([name, label], index) =>
        `<div style="display:flex;align-items:center;gap:16px;height:46px;${index ? 'border-top:1px solid var(--line)' : ''}">${icon(name, { size: 24, colour: hex('ink') })}<span style="font-size:16px;line-height:22px;font-weight:500">${h(label)}</span></div>`,
    )
    .join('')}</div>`;
}

function columnBlock(x, width, title, figure, points) {
  return `<div class="abs" style="left:${x}px;top:${figureTop}px;width:${width}px;height:${figureHeight}px">${figure}</div>
<div class="abs" style="left:${x}px;top:${figureTop + figureHeight + 48}px;width:${width}px">
<p class="h">${h(title)}</p>
<ul class="list" style="margin-top:12px">${points.map((point) => `<li>${point}</li>`).join('')}</ul>
</div>`;
}

export function visualLanguagePage(kit, { number, page: pageNo }) {
  const width = span(4);

  return `<section class="pg">
${folio({ number, title: 'Visual language' })}
<h2 class="abs title" style="left:${col(1) - 3}px;top:120px;width:${span(6)}px">Visual language</h2>
<p class="abs lead" style="left:${col(7)}px;top:124px;width:${span(6)}px">Calm, flat and exact. Space, type and real structure make the picture. The mark is used whole, once, from the logo files.</p>
${columnBlock(col(1), width, 'Composition', compositionFigure(kit, width), [
  'One message per surface, set large.',
  'Left-aligned, with an outer margin of 1/20 of the width.',
  'Empty space is part of the layout, not left over.',
])}
${columnBlock(col(5), width, 'Diagrams', diagramFigure(kit, width), [
  'Draw real steps, states and relations, read from their source.',
  'Nevo Blue carries one meaning; a legend names it.',
  'Outlined nodes, thin lines, rounded corners, no shadows.',
])}
${columnBlock(col(9), width, 'Icons', iconFigure(kit, width), [
  'Lucide outline icons: 2 px stroke on a 24 px grid.',
  'One colour: the text colour, or Nevo Blue for the meaning it already carries.',
  'An icon sits beside its label; it does not replace it.',
])}
${pageNumber(pageNo)}
</section>`;
}

/** The candidate devices, shown large, each with what it is, why it is ours and where it is used. */
export function candidateDevicesPage(kit, { number, page: pageNo }) {
  const { hex, context } = kit;
  const demoTop = 344;
  const left = col(1);
  const right = col(7);
  const width = span(6) - 24;
  const textX = col(2) + 24;
  const steps = workflowSteps(context, 'specification');
  const describe = (x, title, rows) =>
    `<div class="abs" style="left:${x}px;top:610px;width:${width}px"><p class="h">${h(title)}</p><ul class="list" style="margin-top:12px">${rows
      .map(([term, text]) => `<li><b>${term}</b>&ensp;${h(text)}</li>`)
      .join('')}</ul></div>`;

  return `<section class="pg">
${folio({ number, title: 'Visual language' })}
<p class="abs" style="left:${col(1)}px;top:112px;font-size:13px;line-height:20px;font-weight:600;color:var(--blue)">Proposals for owner decision</p>
<h2 class="abs title" style="left:${col(1) - 3}px;top:140px;width:${span(7)}px">Candidate devices</h2>
<p class="abs lead" style="left:${col(7)}px;top:144px;width:${span(6)}px">Neither uses the mark. Both come from what Nevo SpecFlow does: it numbers its Specifications, and it records where each one stands.</p>

<div class="abs" style="left:${left}px;top:${demoTop - 24}px;width:${width}px;height:1px;background:var(--ink)"></div>
${clause('2.1', { x: textX, top: demoTop + 30, size: 56, colour: hex('nevo-blue'), weight: 400, gap: 0.3 })}
<p class="abs" style="left:${textX - 3}px;top:${demoTop + 22}px;width:${width - (textX - left)}px;font-size:56px;line-height:64px;font-weight:700;letter-spacing:-.02em">The owner decides.</p>
<p class="abs body" style="left:${textX}px;top:${demoTop + 168}px;width:${width - (textX - left) - 40}px">Agents propose options with a recommendation and implement approved work.</p>

<div class="abs" style="left:${right}px;top:${demoTop - 24}px;width:${width + 24}px;height:1px;background:var(--ink)"></div>
${stateRail({
  steps,
  current: 4,
  x: right + 7,
  y: demoTop + 100,
  width: width + 24 - 14 - 64,
  node: 14,
  label: 12,
  labelWidth: 150,
  numbered: true,
  stagger: true,
  colours: {
    line: hex('line-strong-light'),
    done: hex('ink'),
    current: hex('nevo-blue'),
    ground: hex('paper'),
    text: hex('ink'),
    muted: hex('text-secondary-light'),
  },
})}

${describe(left, 'A  ·  Clause number', [
  [
    'What',
    'A section number in Inter 400 and the accent colour, hung in the margin beside a headline.',
  ],
  ['Why', 'Every Specification is a numbered document; the page reads like one.'],
  ['Shown on', 'the statement and workflow slides.'],
])}
${describe(right, 'B  ·  State rail', [
  ['What', 'One line with a node per real step: passed, current with a ring, next outlined.'],
  ['Why', 'Recording where each Specification stands is what the engine does.'],
  [
    'Rules',
    'Leaves the frame at one edge, sits on a fixed baseline, rings the current step in the accent colour, and shows only real workflow steps.',
  ],
  ['Shown on', 'cover C, the workflow slide and the social card.'],
])}
${pageNumber(pageNo)}
</section>`;
}
