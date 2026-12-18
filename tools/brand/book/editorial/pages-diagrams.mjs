// Diagrams: the documentation diagrams from the diagram modules, one per page, under the chapter
// line with the diagram's own title and a one-line caption. The fragment's own padding falls into
// the page margin, so the drawing lines up with the text column and is shown at full size.
import {
  architectureDiagram,
  businessProcessExample,
  processDocumentation,
  workflowRange,
} from './diagrams/index.mjs';
import { PAD } from './diagrams/theme.mjs';
import { at, col, h, shell, shown, span } from './parts.mjs';

const top = 188;
const bottom = 816;

function diagramPage({ art, chapter, pageNo, caption }) {
  const scale = Math.min(
    (span(12) + 2 * PAD) / art.width,
    (bottom - top + 2 * PAD) / art.height,
    1,
  );

  return shell({
    chapter,
    pageNo,
    body: `<h2 class="abs" style="left:${col(1) - 2}px;top:84px;width:${span(12)}px;font-size:36px;line-height:44px;font-weight:600;letter-spacing:-.025em">${h(art.title)}</h2>
${at({ x: col(1), y: 134, width: span(12) }, `<p class="body">${h(caption)}</p>`)}
${shown(art, col(1) - PAD * scale, top - PAD * scale, art.width * scale)}`,
  });
}

/** One workflow next to its YAML, with two more definitions in the same grammar. */
export function workflowRangePage(kit, args) {
  return diagramPage({
    ...args,
    art: workflowRange(kit, { theme: 'light' }),
    caption:
      'Steps, who may run them, results, returns and escalation are all fields in a YAML definition.',
  });
}

/** The standard Specification and Task workflows as a documentation diagram. */
export function processPage(kit, args) {
  return diagramPage({
    ...args,
    art: processDocumentation(kit, { theme: 'light' }),
    caption: 'A documentation diagram shows the complete definition and is drawn from its YAML.',
  });
}

/** The architecture overview. */
export function architecturePage(kit, args) {
  return diagramPage({
    ...args,
    art: architectureDiagram(kit, { theme: 'light' }),
    caption:
      'Architecture diagrams show the real components, their responsibilities and their connections.',
  });
}

/** A business process outside the product, drawn in the same visual language. */
export function businessProcessPage(kit, args) {
  return diagramPage({
    ...args,
    art: businessProcessExample(kit, { theme: 'light' }),
    caption:
      'The same language works for any process: roles, steps, decisions, waits, returns and end states.',
  });
}
