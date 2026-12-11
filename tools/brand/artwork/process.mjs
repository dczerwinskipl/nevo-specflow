// Business process: the Specification lifecycle, read from the standard Specification and Task
// workflow definitions — steps, executors, gates (transitions with a result), the forward labels,
// and the transitions that go back with required feedback. Light and dark.
import { el, escapeHtml } from '../lib/html.mjs';
import { svg } from '../lib/motif.mjs';
import { themeColours, typeStyle } from '../lib/theme.mjs';
import {
  application,
  arrowMarker,
  artboard,
  at,
  badge,
  lockup,
  lockupVariant,
  text,
  workflowChain,
} from './common.mjs';

const capitalise = (word) => word.charAt(0).toUpperCase() + word.slice(1);

function stepNode(context, c, chain, step, number, { x, y, width, height }) {
  const { brand } = context;
  const waiting = step.executors.length === 0;

  return at(
    x,
    y,
    {
      width,
      height,
      'box-sizing': 'border-box',
      padding: '18px 20px 16px',
      background: waiting ? 'transparent' : c.ground,
      border: `1.5px ${waiting ? 'dashed' : 'solid'} ${c.lineStrong}`,
      'border-radius': 12,
      display: 'flex',
      'flex-direction': 'column',
    },
    [
      el(
        'div',
        { display: 'flex', 'align-items': 'center', gap: 8, height: 18 },
        [
          text(brand, 'label', c.textSecondary, String(number).padStart(2, '0'), { flex: 1 }),
          ...step.executors.map((kind) => badge(kind, { stroke: c.text, size: 15 })),
          chain.isGate(step) ? badge('gate', { stroke: c.text, size: 17 }) : '',
        ].join(''),
      ),
      el(
        'div',
        {
          'margin-top': 14,
          'font-size': 20,
          'line-height': '26px',
          'font-weight': 600,
          'letter-spacing': '-0.01em',
          color: c.text,
          flex: 1,
        },
        escapeHtml(step.title),
      ),
      step.forward ? text(brand, 'caption', c.textSecondary, `→ ${step.forward.label}`) : '',
    ].join(''),
  );
}

/** A U-shaped return path under (depth > 0) or over (depth < 0) a row of nodes. */
function returnPath(fromX, toX, y, depth, colour, marker) {
  const sign = Math.sign(depth);
  const r = 16;

  return `<path d="M${fromX} ${y + sign * 6}V${y + depth - sign * r}Q${fromX} ${y + depth} ${fromX - r} ${y + depth}H${toX + r}Q${toX} ${y + depth} ${toX} ${y + depth - sign * r}V${y + sign * 10}" stroke="${colour}" stroke-width="2" stroke-dasharray="6 6" fill="none" marker-end="url(#${marker})"/>`;
}

function processDiagram(context, theme) {
  const { brand, product, colours } = context;
  const item = application(brand, 'process-diagram');
  const { labels } = item;
  const c = themeColours(brand, colours, theme);
  const [width, height] = item.size;
  const { margin } = brand.geometry.layout;
  const spec = workflowChain(product.workflows.specification);
  const task = workflowChain(product.workflows.task);
  const prefix = `process-${theme}`;
  const marker = `${prefix}-arrow`;
  const markerMuted = `${prefix}-arrow-muted`;
  const lines = [];
  const html = [];

  // Specification row.
  const endWidth = 148;
  const gap = 40;
  const nodeWidth = (width - 2 * margin - endWidth - spec.steps.length * gap) / spec.steps.length;
  const rowY = 336;
  const nodeHeight = 164;
  const nodes = spec.steps.map((step, index) => ({
    step,
    x: margin + index * (nodeWidth + gap),
  }));
  const endX = margin + spec.steps.length * (nodeWidth + gap);
  nodes.forEach((node, index) => {
    html.push(
      stepNode(context, c, spec, node.step, index + 1, {
        x: node.x,
        y: rowY,
        width: nodeWidth,
        height: nodeHeight,
      }),
    );
    const x2 = index + 1 < nodes.length ? nodes[index + 1].x : endX;
    lines.push(
      `<path d="M${node.x + nodeWidth + 4} ${rowY + nodeHeight / 2}H${x2 - 6}" stroke="${c.highlight}" stroke-width="3" fill="none" marker-end="url(#${marker})"/>`,
    );
  });
  html.push(
    at(
      endX,
      rowY + nodeHeight / 2 - 26,
      {
        width: endWidth,
        height: 52,
        'box-sizing': 'border-box',
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'center',
        'border-radius': 26,
        // End states are outlined: Nevo Blue encodes the main path only (see the legend).
        border: `2px solid ${c.lineStrong}`,
        color: c.text,
        ...typeStyle(brand, 'body'),
        'font-weight': 600,
      },
      escapeHtml(capitalise(spec.terminal)),
    ),
  );

  // Returns under the Specification row, the deeper one for the later source.
  const centre = (id, offset) => {
    const node = nodes.find((candidate) => candidate.step.id === id);

    return node.x + nodeWidth / 2 + offset;
  };

  spec.returns
    .slice()
    .sort((a, b) => centre(a.from, 0) - centre(b.from, 0))
    .forEach((transition, index) => {
      const depth = 56 + index * 64;
      const fromX = centre(transition.from, -24);
      const toX = centre(transition.to, -40 + index * 32);
      const y = rowY + nodeHeight;
      lines.push(returnPath(fromX, toX, y, depth, c.lineStrong, markerMuted));
      const label = `${transition.label}${transition.feedback === 'required' ? ' · feedback required' : ''}`;
      html.push(
        at(
          margin,
          y + depth - 9,
          { width: toX - 16 - margin, 'text-align': 'right' },
          text(brand, 'caption', c.textSecondary, label),
        ),
      );
    });

  // The Task panel, linked to the waiting step.
  const waiting = nodes.find((node) => node.step.executors.length === 0);
  const panel = { x: 1000, y: 704, width: width - margin - 1000, height: 312 };
  const linkX = waiting.x + nodeWidth - 40;
  lines.push(
    `<path d="M${linkX} ${rowY + nodeHeight}V${panel.y}" stroke="${c.lineStrong}" stroke-width="2" fill="none"/>`,
    `<circle cx="${linkX}" cy="${rowY + nodeHeight}" r="4" fill="${c.lineStrong}"/>`,
  );
  const taskWidth = 200;
  const taskGap = 64;
  const taskY = panel.y + 88;
  const taskHeight = 116;
  const taskNodes = task.steps.map((step, index) => ({
    step,
    x: panel.x + 40 + index * (taskWidth + taskGap),
  }));
  const taskEndX = panel.x + 40 + task.steps.length * (taskWidth + taskGap);
  const under = at(
    panel.x,
    panel.y,
    { width: panel.width, height: panel.height, background: c.surface, 'border-radius': 24 },
    '',
  );
  html.push(
    at(
      panel.x + 40,
      panel.y + 32,
      { width: panel.width - 80 },
      el(
        'div',
        { display: 'flex', 'justify-content': 'space-between', 'align-items': 'baseline' },
        [
          text(brand, 'body', c.text, labels.taskPanel, { 'font-weight': 600 }),
          text(brand, 'caption', c.textSecondary, product.workflows.task.title),
        ].join(''),
      ),
    ),
  );
  taskNodes.forEach((node, index) => {
    html.push(
      stepNode(context, c, task, node.step, index + 1, {
        x: node.x,
        y: taskY,
        width: taskWidth,
        height: taskHeight,
      }),
    );
    const x2 = index + 1 < taskNodes.length ? taskNodes[index + 1].x : taskEndX;
    lines.push(
      `<path d="M${node.x + taskWidth + 4} ${taskY + taskHeight / 2}H${x2 - 6}" stroke="${c.highlight}" stroke-width="3" fill="none" marker-end="url(#${marker})"/>`,
    );
  });
  html.push(
    at(
      taskEndX,
      taskY + taskHeight / 2 - 22,
      {
        height: 44,
        padding: '0 20px',
        display: 'flex',
        'align-items': 'center',
        'border-radius': 22,
        border: `1.5px solid ${c.lineStrong}`,
        color: c.text,
        ...typeStyle(brand, 'caption'),
        'font-weight': 600,
      },
      escapeHtml(capitalise(task.terminal)),
    ),
  );
  const rejected = task.returns.find((transition) => !transition.escalate);
  const taskCentre = (id, offset) =>
    taskNodes.find((node) => node.step.id === id).x + taskWidth / 2 + offset;
  lines.push(
    returnPath(
      taskCentre(rejected.from, 0),
      taskCentre(rejected.to, 0),
      taskY + taskHeight,
      36,
      c.lineStrong,
      markerMuted,
    ),
  );
  html.push(
    at(
      taskCentre(rejected.to, 16),
      taskY + taskHeight + 44,
      {
        width: taskCentre(rejected.from, 0) - taskCentre(rejected.to, 0) - 32,
        'text-align': 'center',
      },
      text(brand, 'caption', c.textSecondary, `${rejected.label} · next attempt`),
    ),
  );

  // Header, legend and the attempt example on the left.
  html.push(
    at(
      margin,
      margin,
      { width: 1240 },
      [
        text(brand, 'label', c.textSecondary, item.eyebrow),
        text(brand, 'title', c.text, item.headline, { 'margin-top': 16 }),
        text(brand, 'lead', c.textSecondary, product.workflows.specification.description, {
          'margin-top': 16,
        }),
      ].join(''),
    ),
    at(
      width - margin - 56 * (product.mark.field.width / product.mark.field.height),
      margin,
      {},
      lockup(context, {
        composition: 'mark',
        variant: lockupVariant(context, theme),
        markHeight: 56,
        prefix: `${prefix}-mark`,
      }),
    ),
    at(
      margin,
      704,
      { width: 840 },
      [
        // The legend is set large enough to stay readable where the diagram is shown reduced (book).
        text(brand, 'label', c.textSecondary, 'Legend', {}, 1.5),
        el(
          'div',
          {
            display: 'grid',
            'grid-template-columns': '1fr 1fr',
            gap: '16px 32px',
            'margin-top': 20,
          },
          [
            ['human', labels.person],
            ['agent', labels.agent],
            ['gate', labels.gate],
            ['main', labels.mainPath],
            ['return', labels.returnPath],
            ['waiting', labels.waiting],
          ]
            .map(([kind, label]) => {
              const glyphs = {
                main: svg(32, 16, `<path d="M2 8H28" stroke="${c.highlight}" stroke-width="3"/>`),
                return: svg(
                  32,
                  16,
                  `<path d="M2 8H30" stroke="${c.lineStrong}" stroke-width="2" stroke-dasharray="6 6"/>`,
                ),
                waiting: el('div', {
                  width: 30,
                  height: 14,
                  'box-sizing': 'border-box',
                  border: `1.5px dashed ${c.lineStrong}`,
                  'border-radius': 4,
                }),
              };
              const glyph = glyphs[kind] ?? badge(kind, { stroke: c.text, size: 16 });

              return el(
                'div',
                { display: 'flex', gap: 12, 'align-items': 'center' },
                [
                  el(
                    'div',
                    { width: 32, display: 'flex', 'justify-content': 'center', flex: 'none' },
                    glyph,
                  ),
                  text(brand, 'lead', c.text, label),
                ].join(''),
              );
            })
            .join(''),
        ),
        el(
          'div',
          { 'margin-top': 40, 'padding-left': 20, 'border-left': `3px solid ${c.line}` },
          text(brand, 'lead', c.textSecondary, item.attempt),
        ),
      ].join(''),
    ),
  );

  const defs = `<defs>${arrowMarker(marker, c.highlight)}${arrowMarker(markerMuted, c.lineStrong)}</defs>`;

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [under, at(0, 0, {}, svg(width, height, defs + lines.join(''))), ...html].join(''),
  );
}

export function processArtworks(context) {
  const item = application(context.brand, 'process-diagram');

  return item.themes.map((theme) => ({
    file: `examples/${item.id}-${theme}.png`,
    title: `${item.title}, ${theme}`,
    width: item.size[0],
    height: item.size[1],
    html: processDiagram(context, theme),
  }));
}
