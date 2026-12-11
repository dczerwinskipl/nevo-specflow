// Candidate brand devices, proposed for the owner's decision. Neither uses the mark's geometry,
// bands or ribbons: both come from what the product does (numbered Specifications, recorded state).
//
//  - Clause number: a section number hung in the margin to the left of a headline, in tabular
//    Inter 400, in the accent colour. Any page then reads like a numbered Specification.
//  - State rail: one hairline with a node per real workflow step. Passed steps are filled, the
//    current step is the accent colour with a ring, later steps are outlined. It shows where a
//    thing stands, the one thing the engine records. Proposed rules: it leaves the frame at one
//    edge, sits on a fixed baseline, rings the current step in the accent colour (Nevo Blue;
//    white on Nevo Blue) and shows only real workflow steps.
import { workflowChain } from '../../artwork/common.mjs';
import { h } from './kit.mjs';

/** The steps of a product workflow, read from its definition, plus its terminal. */
export function workflowSteps(context, id) {
  const chain = workflowChain(context.product.workflows[id]);

  return [...chain.steps.map((step) => step.title), 'Completed'];
}

/**
 * A clause number hung left of a text block: positioned so its right edge sits `gap` px before
 * `x` and its baseline shares the first line's cap height.
 */
export function clause(number, { x, top, size, colour, gap = 0.5, weight = 400 }) {
  const width = size * 3;

  return `<span class="abs num" style="left:${x - width - size * gap}px;top:${top}px;width:${width}px;text-align:right;font-size:${size}px;line-height:1;font-weight:${weight};letter-spacing:-.02em;color:${colour}">${h(number)}</span>`;
}

/**
 * The state rail. `x`/`y` place the rail line; nodes are spread over `width`, and the line runs
 * on past the first or last node by `bleedStart` / `bleedEnd` px (to leave the page at one edge). Labels sit under the nodes, left-aligned to them;
 * `stagger` puts every second label above the line when steps are close together.
 */
export function stateRail({
  steps,
  current,
  x,
  y,
  width,
  node = 14,
  colours,
  label = 13,
  labelWidth,
  bleedStart = 0,
  bleedEnd = 0,
  numbered = false,
  stagger = false,
}) {
  const pitch = width / (steps.length - 1 || 1);
  const ring = node * 0.9;
  const line = `<div class="abs" style="left:${x - bleedStart}px;top:${y - 0.75}px;width:${width + bleedStart + bleedEnd}px;height:1.5px;background:${colours.line}"></div>
<div class="abs" style="left:${x - bleedStart}px;top:${y - 1}px;width:${pitch * current + bleedStart}px;height:2px;background:${colours.done}"></div>`;
  const nodes = steps
    .map((step, index) => {
      const cx = x + pitch * index;
      const state = index < current ? 'done' : index === current ? 'current' : 'next';
      const fill =
        state === 'done' ? colours.done : state === 'current' ? colours.current : colours.ground;
      const stroke = state === 'next' ? colours.line : fill;
      const halo =
        state === 'current'
          ? `<div class="abs" style="left:${cx - node / 2 - ring}px;top:${y - node / 2 - ring}px;width:${node + 2 * ring}px;height:${node + 2 * ring}px;border-radius:50%;box-shadow:inset 0 0 0 1.5px ${colours.current}"></div>`
          : '';
      const above = stagger && index % 2 === 1;
      const text = `<p class="abs" style="left:${cx - node / 2}px;top:${above ? y - node / 2 - ring - 10 : y + node / 2 + ring + 10}px;${above ? 'transform:translateY(-100%);' : ''}width:${labelWidth ?? pitch - 12}px;font-size:${label}px;line-height:${Math.round(label * 1.35)}px;font-weight:${state === 'current' ? 600 : 500};color:${state === 'next' ? colours.muted : colours.text}">${numbered ? `<span class="num" style="display:block">${String(index + 1).padStart(2, '0')}</span>` : ''}${h(step)}</p>`;

      return `${halo}<div class="abs" style="left:${cx - node / 2}px;top:${y - node / 2}px;width:${node}px;height:${node}px;border-radius:50%;background:${fill};box-shadow:inset 0 0 0 1.5px ${stroke}"></div>${text}`;
    })
    .join('');

  return line + nodes;
}
