// Diagrams: the documentation diagrams from the diagram modules, one per page, under the chapter
// line with the diagram's own title and a short caption.
import { architectureDiagram, processDocumentation, workflowRange } from './diagrams/index.mjs';
import { at, col, h, page, shell, shown, span } from './parts.mjs';

const { height: H } = page;
const top = 172;

function diagramPage({ art, chapter, pageNo, caption }) {
  const scale = Math.min(span(12) / art.width, (H - top - 100) / art.height, 1);

  return shell({
    chapter,
    pageNo,
    body: `<h2 class="abs" style="left:${col(1) - 2}px;top:84px;width:${span(12)}px;font-size:36px;line-height:44px;font-weight:600;letter-spacing:-.025em">${h(art.title)}</h2>
${at({ x: col(1), y: 134, width: span(12) }, `<p class="body">${h(caption)}</p>`)}
${shown(art, col(1), top, art.width * scale)}`,
  });
}

/** One workflow with each visual element tied to the YAML field that defines it. */
export function workflowRangePage(kit, args) {
  return diagramPage({
    ...args,
    art: workflowRange(kit, { theme: 'light' }),
    caption:
      'Every step, who may do it, the results, transitions, returns and escalation are defined in YAML. Teams shape the workflow to their process. Each callout points from the drawing to the field that defines it.',
  });
}

/** The standard Specification and Task workflows as a documentation diagram. */
export function processPage(kit, args) {
  return diagramPage({
    ...args,
    art: processDocumentation(kit, { theme: 'light' }),
    caption:
      'A documentation diagram is complete and exact, and is drawn from the definition it shows. A presentation version may leave out detail but not change the meaning.',
  });
}

/** The architecture overview. */
export function architecturePage(kit, args) {
  return diagramPage({
    ...args,
    art: architectureDiagram(kit, { theme: 'light' }),
    caption:
      'Architecture diagrams name the real parts and what passes between them. Nevo Blue has one meaning per diagram, and the legend states it.',
  });
}
