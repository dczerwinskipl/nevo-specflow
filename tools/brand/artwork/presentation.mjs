// Product presentation: cover, section divider and a content slide with a small diagram of the
// standard Task workflow (read from its definition). Light and dark.
import { el, escapeHtml } from '../lib/html.mjs';
import { bandsAndRibbon, svg } from '../lib/motif.mjs';
import { themeColours, typeStyle } from '../lib/theme.mjs';
import {
  application,
  arrowMarker,
  artboard,
  at,
  badge,
  copy,
  lockup,
  lockupVariant,
  text,
  workflowChain,
} from './common.mjs';

function cover(context, theme, slide, size) {
  const { brand, product, colours } = context;
  const c = themeColours(brand, colours, theme);
  const [width, height] = size;
  const { margin } = brand.geometry.layout;
  const bandWidth = 120;
  const gap = 32;
  const x0 = width - margin - 5 * bandWidth - 4 * gap;
  const column = (index) => x0 + index * (bandWidth + gap);
  // Neutral bands give the rhythm; the two brand bands carry the fold, the ribbon is the one
  // gradient moment.
  const bands = [
    { x: column(0), y: 336, height: 464, fill: c.surface },
    { x: column(1), y: 200, height: 560, fill: colours.hex('deep-blue') },
    { x: column(2), y: 112, height: 584, fill: c.surface },
    { x: column(3), y: 304, height: 592, fill: colours.hex('teal') },
    { x: column(4), y: 448, height: 456, fill: c.surface },
  ];
  const motif = bandsAndRibbon({
    prefix: `cover-${theme}`,
    brand,
    colours,
    mark: product.mark,
    width: bandWidth,
    bands,
    ribbon: { from: 1, to: 3 },
  });

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      at(0, 0, {}, svg(width, height, motif)),
      at(
        margin,
        margin,
        {},
        lockup(context, {
          variant: lockupVariant(context, theme),
          markHeight: 56,
          prefix: `cover-logo-${theme}`,
        }),
      ),
      at(
        margin,
        600,
        { width: 900 },
        [
          text(brand, 'label', c.textSecondary, slide.eyebrow),
          text(brand, 'display', c.text, copy(brand, slide.headline), { 'margin-top': 24 }),
          text(brand, 'lead', c.textSecondary, slide.lead, { 'margin-top': 24, 'max-width': 760 }),
        ].join(''),
      ),
    ].join(''),
  );
}

function footer(context, theme, item, c, size, slide) {
  // Real slide numbers (the large section number on the slide is a different thing).
  const page = `${item.slides.indexOf(slide) + 1} / ${item.slides.length}`;
  const { brand } = context;
  const [width, height] = size;
  const { margin } = brand.geometry.layout;

  return [
    at(
      margin,
      height - margin - 32,
      {},
      lockup(context, {
        variant: lockupVariant(context, theme),
        markHeight: 32,
        prefix: `slide-${slide.id}-logo-${theme}`,
      }),
    ),
    at(
      width - margin - 400,
      height - margin - 24,
      { width: 400, 'text-align': 'right' },
      text(brand, 'caption', c.textSecondary, `${item.footer} · ${page}`),
    ),
  ].join('');
}

function divider(context, theme, item, slide, size) {
  const { brand, product, colours } = context;
  const c = themeColours(brand, colours, theme);
  const [width, height] = size;
  const { margin } = brand.geometry.layout;
  const bandWidth = 96;
  const gap = 24;
  const x0 = width - margin - 5 * bandWidth - 4 * gap;
  // Bands hang from the top edge and stop above the footer; one band is the highlight, flat.
  const bottoms = [520, 776, 640, 880, 408];
  const bands = bottoms.map((bottom, index) => ({
    x: x0 + index * (bandWidth + gap),
    y: -bandWidth,
    height: bottom + bandWidth,
    fill: index === 1 ? c.highlight : c.surface,
  }));

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      at(
        0,
        0,
        {},
        svg(
          width,
          height,
          bandsAndRibbon({
            prefix: `divider-${theme}`,
            brand,
            colours,
            mark: product.mark,
            width: bandWidth,
            bands,
          }),
        ),
      ),
      at(
        margin,
        360,
        { width: 1180 },
        [
          text(brand, 'display', c.textSecondary, slide.number),
          text(brand, 'display', c.text, slide.headline, { 'margin-top': 16 }),
          text(brand, 'lead', c.textSecondary, slide.lead, { 'margin-top': 24, 'max-width': 720 }),
        ].join(''),
      ),
      footer(context, theme, item, c, size, slide),
    ].join(''),
  );
}

/** The standard Task workflow as a small left-to-right diagram with its return paths. */
function taskDiagram(context, theme, c, workflow, prefix) {
  const { brand } = context;
  const chain = workflowChain(workflow);
  const nodeWidth = 248;
  const nodeHeight = 132;
  const gap = 96;
  const top = 150;
  const width = 2 * nodeWidth + gap + gap + 200;
  const height = 470;
  const nodes = chain.steps.map((step, index) => ({ step, x: index * (nodeWidth + gap), y: top }));
  const endX = nodes.length * (nodeWidth + gap);
  const lines = [];
  const labels = [];
  const marker = `${prefix}-arrow`;
  const markerMuted = `${prefix}-arrow-muted`;
  nodes.forEach((node, index) => {
    const x1 = node.x + nodeWidth;
    const x2 = index + 1 < nodes.length ? nodes[index + 1].x : endX;
    lines.push(
      `<path d="M${x1 + 6} ${top + nodeHeight / 2}H${x2 - 8}" stroke="${c.highlight}" stroke-width="3" fill="none" marker-end="url(#${marker})"/>`,
    );
  });
  // Returns: below for a rejected review, above for an escalation.
  chain.returns.forEach((transition) => {
    const from = nodes.find((node) => node.step.id === transition.from);
    const to = nodes.find((node) => node.step.id === transition.to);
    const below = !transition.escalate;
    const y = below ? top + nodeHeight : top;
    const depth = below ? 88 : -88;
    const fromX = from.x + nodeWidth / 2 + 24;
    const toX = to.x + nodeWidth / 2 - 24;
    lines.push(
      `<path d="M${fromX} ${y + (below ? 6 : -6)}V${y + depth - Math.sign(depth) * 16}Q${fromX} ${y + depth} ${fromX - 16} ${y + depth}H${toX + 16}Q${toX} ${y + depth} ${toX} ${y + depth - Math.sign(depth) * 16}V${y + (below ? 8 : -8)}" stroke="${c.lineStrong}" stroke-width="2" stroke-dasharray="6 6" fill="none" marker-end="url(#${markerMuted})"/>`,
    );
    const label = `${transition.label}${transition.feedback === 'required' ? ' · feedback required' : ''}${transition.escalate ? ' · escalates' : ''}`;
    labels.push(
      at(
        toX - 120,
        y + depth + (below ? 12 : -30),
        { width: fromX - toX + 240 },
        text(brand, 'caption', c.textSecondary, label, { 'text-align': 'center' }),
      ),
    );
  });
  const nodeHtml = nodes.map(({ step, x }) =>
    at(
      x,
      top,
      {
        width: nodeWidth,
        height: nodeHeight,
        'box-sizing': 'border-box',
        padding: '20px 24px',
        background: c.ground,
        border: `1.5px solid ${c.lineStrong}`,
        'border-radius': 12,
        display: 'flex',
        'flex-direction': 'column',
        'justify-content': 'space-between',
      },
      [
        el(
          'div',
          { display: 'flex', gap: 8, 'align-items': 'center' },
          [
            ...step.executors.map((kind) => badge(kind, { stroke: c.text, size: 16 })),
            chain.isGate(step) ? badge('gate', { stroke: c.text, size: 18 }) : '',
          ].join(''),
        ),
        text(brand, 'heading', c.text, step.title),
      ].join(''),
    ),
  );
  const end = at(
    endX,
    top + nodeHeight / 2 - 28,
    {
      height: 56,
      padding: '0 28px',
      display: 'flex',
      'align-items': 'center',
      'border-radius': 28,
      'box-sizing': 'border-box',
      // End states are outlined, as in the process diagram: Nevo Blue encodes the main path only.
      border: `2px solid ${c.lineStrong}`,
      color: c.text,
      ...typeStyle(brand, 'body'),
      'font-weight': 600,
    },
    escapeHtml(chain.terminal.charAt(0).toUpperCase() + chain.terminal.slice(1)),
  );
  const defs = `<defs>${arrowMarker(marker, c.highlight)}${arrowMarker(markerMuted, c.lineStrong)}</defs>`;

  return {
    width,
    height,
    html: [
      at(0, 0, {}, svg(width, height, defs + lines.join(''))),
      ...nodeHtml,
      end,
      ...labels,
    ].join(''),
  };
}

/** A one-line legend of the actor badges, labelled from brand.json. */
export function legend(context, c, kinds) {
  const { labels } = application(context.brand, 'process-diagram');
  const names = { human: labels.person, agent: labels.agent, gate: labels.gate };

  return el(
    'div',
    { display: 'flex', gap: 24, 'align-items': 'center' },
    kinds
      .map((kind) =>
        el(
          'div',
          { display: 'flex', gap: 8, 'align-items': 'center' },
          [
            badge(kind, { stroke: c.text, size: 16 }),
            text(context.brand, 'caption', c.textSecondary, names[kind]),
          ].join(''),
        ),
      )
      .join(''),
  );
}

function content(context, theme, item, slide, size) {
  const { brand, product, colours } = context;
  const c = themeColours(brand, colours, theme);
  const [width, height] = size;
  const { margin } = brand.geometry.layout;
  const diagram = taskDiagram(
    context,
    theme,
    c,
    product.workflows.presentation,
    `content-${theme}`,
  );
  const panelX = 840;
  const panelWidth = width - margin - panelX;
  const panelHeight = 640;
  const points = slide.points
    .map((point, index) =>
      el(
        'div',
        { display: 'flex', gap: 24, 'margin-top': index ? 32 : 0 },
        [
          text(brand, 'lead', c.highlightText, String(index + 1).padStart(2, '0'), {
            'font-weight': 600,
            width: 32,
            flex: 'none',
          }),
          text(brand, 'lead', c.text, point),
        ].join(''),
      ),
    )
    .join('');

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      at(
        margin,
        margin,
        { width: width - 2 * margin },
        [
          text(brand, 'label', c.textSecondary, `${slide.number} · ${slide.section}`),
          text(brand, 'title', c.text, slide.headline, { 'margin-top': 16 }),
        ].join(''),
      ),
      at(margin, 232, { width: 640 }, points),
      at(
        panelX,
        216,
        {
          width: panelWidth,
          height: panelHeight,
          background: c.surface,
          'border-radius': 24,
        },
        [
          at(
            (panelWidth - diagram.width) / 2,
            64,
            { width: diagram.width, height: diagram.height },
            diagram.html,
          ),
          at(
            48,
            panelHeight - 48 - 18,
            { display: 'flex', gap: 32, 'align-items': 'center', width: panelWidth - 96 },
            [
              text(brand, 'caption', c.textSecondary, slide.caption, { flex: 1 }),
              legend(context, c, ['human', 'agent', 'gate']),
            ].join(''),
          ),
        ].join(''),
      ),
      footer(context, theme, item, c, size, slide),
    ].join(''),
  );
}

export function presentationArtworks(context) {
  const item = application(context.brand, 'presentation');
  const builders = { cover, divider, content };

  return item.themes.flatMap((theme) =>
    item.slides.map((slide) => ({
      file: `examples/${item.id}-${slide.id}-${theme}.png`,
      title: `${item.title}: ${slide.title}, ${theme}`,
      width: item.size[0],
      height: item.size[1],
      html:
        slide.id === 'cover'
          ? cover(context, theme, slide, item.size)
          : builders[slide.id](context, theme, item, slide, item.size),
    })),
  );
}
