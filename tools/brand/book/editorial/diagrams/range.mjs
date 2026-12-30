// What a team can configure: one workflow next to its YAML. The standard Task workflow installed by
// Nevo SpecFlow (.nevo/definitions/workflow/task-standard.yaml) carries four numbered markers, each
// at the start of its label, and the same four markers sit in the gutter of the YAML excerpt. Two
// more definitions, the sample plan-execute-review.yaml and the standard Specification workflow,
// are drawn in the same grammar under it. Message: steps, who may do them, results, returns and
// escalation are YAML fields, and teams write their own workflows.
import { h } from '../kit.mjs';
import { block, diagramTheme, elbow, fragment, markers, PAD, stroke, text } from './theme.mjs';

const MONO = 'ui-monospace,Consolas,monospace';

/** A filled numeric callout that ties a visual element to its YAML field. */
const badge = (t, n, size, inline = false) =>
  `<span style="display:${inline ? 'inline-flex;vertical-align:middle;margin-right:' + Math.round(size * 0.4) + 'px' : 'flex'};align-items:center;justify-content:center;flex:none;width:${size}px;height:${size}px;box-sizing:border-box;border-radius:50%;background:${t.text};color:${t.surface};font-size:${Math.round(size * 0.58)}px;line-height:1;font-weight:600;font-family:Inter,sans-serif;font-variant-numeric:tabular-nums">${n}</span>`;

/** The YAML excerpt: one row per line, with a callout in the gutter where a field is explained. */
function yamlPanel(t, lines, { x, y, w, font, lineH, size, radius }) {
  const gutter = Math.round(size * 1.9);
  const pad = Math.round(lineH * 0.7);
  const rows = lines
    .map(
      ([value, n]) =>
        `<div style="position:relative;height:${lineH}px;white-space:pre">${n ? `<span style="position:absolute;left:${-gutter + Math.round(size * 0.2)}px;top:${(lineH - size) / 2}px">${badge(t, n, size)}</span>` : ''}${h(value)}</div>`,
    )
    .join('');

  return {
    height: lines.length * lineH + pad * 2,
    html: block(
      x,
      y,
      w,
      `<div style="margin-left:${gutter}px">${rows}</div>`,
      `box-sizing:border-box;padding:${pad}px ${pad}px ${pad}px ${pad}px;border-radius:${radius}px;background:${t.quiet};color:${t.text};font-family:${MONO};font-size:${font}px;line-height:${lineH}px`,
    ),
  };
}

const bookYaml = [
  ['steps:'],
  ['  - id: implement'],
  ['    # …'],
  ['  - id: review'],
  ['    title: Review'],
  ['    executors: [agent, human]', 1],
  ['    transitions:'],
  ['      - label: Approved', 2],
  ['        result: pass'],
  ['        to: { terminal: completed }'],
  ['      - label: Changes requested', 3],
  ['        result: fail'],
  ['        to: { step: implement }'],
  ['        feedback: required'],
  ['        continuation: auto'],
  ['      - label: The Specification needs a change', 4],
  ['        result: needs-spec-change'],
  ['        to: { step: implement }'],
  ['        feedback: required'],
  ['        escalate: true'],
];

const specSteps = [
  'Gather requirements',
  'Write the Specification',
  'Design the solution',
  'Break the solution down',
  'Review the breakdown',
  'Waiting for Tasks',
  'Acceptance',
];

/**
 * The book page: fragment 1296 × 600 inside the standard padding. Left, the standard Task workflow
 * with four numbered markers, and below it two more definitions drawn in the same grammar; right,
 * the YAML with the same four markers in its gutter.
 */
function drawBook(t) {
  const W = 1296;
  const H = 616;
  const svg = [];
  const html = [];
  const small = `font-size:13px;line-height:18px;color:${t.muted}`;
  const strong = (value) => `<b style="font-weight:600;color:${t.text}">${text(value)}</b>`;
  const file = (value) =>
    `<span style="font-family:${MONO};font-size:13px;color:${t.text}">${text(value)}</span>`;
  const back = { colour: t.muted, width: 1.5, dash: '6 5', head: 'back' };
  const escape = { ...back, colour: t.edge, head: 'edge' };
  const main = { colour: t.main, width: 3, head: 'main' };
  const mini = { ...main, width: 2 };
  const titleStyle = 'font-size:18px;line-height:23px;font-weight:600;letter-spacing:-.01em';

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, edge: t.edge })}</defs>`);

  const box = (x, y, w, hgt, { wait = false, focus = false } = {}) =>
    svg.push(
      `<rect x="${x + 0.75}" y="${y + 0.75}" width="${w - 1.5}" height="${hgt - 1.5}" rx="8" fill="${wait ? t.quiet : t.surface}" stroke="${focus ? t.edge : t.strong}" stroke-width="${focus ? 2 : 1.25}"${wait ? ' stroke-dasharray="5 4"' : ''}/>`,
    );
  const centred = (x, y, w, hgt, value, style) =>
    html.push(
      block(
        x,
        y,
        w,
        value,
        `${style};height:${hgt}px;display:flex;align-items:center;justify-content:center;text-align:center`,
      ),
    );
  const pill = (x, y, w, hgt, size = 16) => {
    svg.push(
      `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${hgt - 2}" rx="${(hgt - 2) / 2}" fill="none" stroke="${t.edge}" stroke-width="2"/>`,
    );
    centred(x, y, w, hgt, 'Completed', `font-size:${size}px;font-weight:600`);
  };

  const arrow = (x0, x1, y, style = main) =>
    svg.push(stroke(t, `M${x0},${y} L${x1 - 2},${y}`, style));
  const note = (x, y, w, n, title, detail) =>
    html.push(
      block(
        x,
        y,
        w,
        `<div style="display:flex;gap:8px;align-items:flex-start">${n ? badge(t, n, 20) : ''}<div>${strong(title)}${detail ? `<br><span style="${small}">${text(detail)}</span>` : ''}</div></div>`,
        'font-size:14px;line-height:20px',
      ),
    );
  const heading = (y, title, detail) =>
    html.push(
      block(
        0,
        y,
        820,
        `<span style="${titleStyle};font-size:20px">${text(title)}</span><span style="margin-left:12px">${detail}</span>`,
      ),
    );

  // 1. The standard Task workflow, annotated: four markers, each at the start of its label.
  heading(0, 'Standard Task workflow', file('task-standard.yaml'));
  const y = 100;
  const hh = 72;
  const mid = y + hh / 2;
  const impl = { x: 0, w: 220 };
  const review = { x: 300, w: 220 };
  const done = { x: 640, w: 180 };
  box(impl.x, y, impl.w, hh);
  box(review.x, y, review.w, hh);
  centred(impl.x, y, impl.w, hh, 'Implement', titleStyle);
  centred(review.x, y, review.w, hh, 'Review', titleStyle);
  arrow(impl.x + impl.w, review.x, mid);
  arrow(review.x + review.w, done.x, mid);
  pill(done.x, y + 8, done.w, hh - 16);
  note(review.x + review.w + 14, mid - 32, 120, 2, 'Approved');

  // Who may do the steps: one bracket over both.
  const bracketY = y - 20;
  svg.push(
    stroke(
      t,
      `M0,${bracketY + 6} L0,${bracketY} L${review.x + review.w},${bracketY} L${review.x + review.w},${bracketY + 6}`,
      { colour: t.strong, width: 1 },
    ),
  );
  html.push(
    block(
      0,
      bracketY - 30,
      520,
      `${badge(t, 1, 20)}${strong('Agent or person')}<span style="${small}">either may do these steps</span>`,
      'display:flex;gap:8px;align-items:center;font-size:14px;line-height:20px',
    ),
  );

  // Returns, nested so they never cross: Changes requested inside, the escalation outside.
  const bottom = y + hh;
  const innerY = bottom + 28;
  svg.push(
    stroke(
      t,
      elbow([
        [review.x + 60, bottom],
        [review.x + 60, innerY],
        [impl.x + 160, innerY],
        [impl.x + 160, bottom + 3],
      ]),
      back,
    ),
  );
  const outerY = bottom + 92;
  svg.push(
    stroke(
      t,
      elbow([
        [review.x + 170, bottom],
        [review.x + 170, outerY],
        [impl.x + 48, outerY],
        [impl.x + 48, bottom + 3],
      ]),
      escape,
    ),
  );
  note(impl.x + 64, innerY + 10, 380, 3, 'Changes requested', 'Back to Implement with feedback');
  note(
    0,
    outerY + 10,
    640,
    4,
    'The Specification needs a change',
    'Back to Implement with feedback; the Task is put on hold and escalated to the Specification.',
  );

  // 2. Two more definitions in the same grammar.
  const otherY = 356;
  html.push(
    block(
      0,
      otherY,
      820,
      `<span style="font-size:15px;line-height:20px;font-weight:600">The same fields define other workflows.</span><span style="${small};margin-left:8px">Teams add, remove and reorder steps, executors, transitions and returns.</span>`,
    ),
  );

  // plan-execute-review.yaml, a sample with no Tasks.
  const aY = otherY + 40;
  html.push(
    block(
      0,
      aY,
      820,
      `${file('plan-execute-review.yaml')}<span style="${small};margin-left:10px">a sample: three steps, no Tasks</span>`,
    ),
  );
  const rowA = aY + 28;
  const miniH = 40;
  ['Plan', 'Execute', 'Review'].forEach((title, i) => {
    const x = i * 150;
    box(x, rowA, 112, miniH);
    centred(x, rowA, 112, miniH, text(title), 'font-size:14px;font-weight:600');
    arrow(x + 112, x + 150, rowA + miniH / 2, mini);
  });
  pill(450, rowA, 124, miniH, 14);
  svg.push(
    stroke(
      t,
      elbow(
        [
          [300 + 56, rowA + miniH],
          [300 + 56, rowA + miniH + 18],
          [150 + 56, rowA + miniH + 18],
          [150 + 56, rowA + miniH + 3],
        ],
        6,
      ),
      back,
    ),
  );
  html.push(block(300 + 68, rowA + miniH + 6, 240, 'Changes requested', small));

  // specification-standard.yaml, installed: step 6 waits while each Task runs task-standard.yaml.
  const cY = rowA + 76;
  html.push(
    block(
      0,
      cY,
      820,
      `${file('specification-standard.yaml')}<span style="${small};margin-left:10px">installed: step 6 waits while each Task runs task-standard.yaml; only a person does step 7</span>`,
    ),
  );
  const rowC = cY + 28;
  const cw = 92;
  const cg = 10;
  const ch = 52;
  specSteps.forEach((title, i) => {
    const x = i * (cw + cg);
    box(x, rowC, cw, ch, { wait: i === 5, focus: i === 6 });
    centred(
      x + 4,
      rowC,
      cw - 8,
      ch,
      text(title),
      'font-size:12px;line-height:15px;font-weight:600;letter-spacing:-.01em',
    );
    arrow(x + cw, x + cw + (i < 6 ? cg : cg + 2), rowC + ch / 2, { ...mini, width: 1.5 });
  });
  pill(7 * (cw + cg) + 4, rowC + 4, 112, ch - 8, 14);

  // 3. The YAML.
  const panelX = 868;
  const panelW = W - panelX;
  html.push(
    block(
      panelX,
      0,
      panelW,
      `<span style="${titleStyle};font-size:20px">The definition</span><span style="${small};margin-left:12px">the Review step</span>`,
    ),
  );
  const panel = yamlPanel(t, bookYaml, {
    x: panelX,
    y: 44,
    w: panelW,
    font: 13,
    lineH: 21,
    size: 20,
    radius: 8,
  });
  html.push(panel.html);
  html.push(
    block(
      panelX,
      44 + panel.height + 16,
      panelW,
      'Each marker points to the YAML field that defines that part of the workflow.',
      small,
    ),
  );

  // Key.
  const keyY = H - 10;
  const key = (x, sample, value) => {
    svg.push(sample(x, keyY));
    html.push(
      block(x + 46, keyY - 10, 260, text(value), `font-size:13px;line-height:20px;color:${t.text}`),
    );
  };

  key(
    0,
    (x, yy) => stroke(t, `M${x},${yy} L${x + 34},${yy}`, { ...main, width: 2.5 }),
    'Main path',
  );
  key(150, (x, yy) => stroke(t, `M${x},${yy} L${x + 34},${yy}`, back), 'Returns (with feedback)');
  key(380, (x, yy) => stroke(t, `M${x},${yy} L${x + 34},${yy}`, escape), 'Escalation');
  key(
    530,
    (x, yy) =>
      `<rect x="${x + 0.75}" y="${yy - 8}" width="32" height="16" rx="4" fill="${t.quiet}" stroke="${t.strong}" stroke-width="1.25" stroke-dasharray="4 3"/>`,
    'The Engine waits',
  );

  return { svg, html, W, H };
}

/** The book figure: one workflow, with each visual element tied to the YAML that defines it. */
export function workflowRange(kit, { theme = 'light', background = false } = {}) {
  const t = diagramTheme(kit, theme);
  const { svg, html, W, H } = drawBook(t);

  return {
    width: W + 2 * PAD,
    height: H + 2 * PAD,
    title: 'Workflow definition in YAML',
    html: fragment(t, {
      width: W,
      height: H,
      label:
        'The standard Task workflow installed by Nevo SpecFlow next to its YAML definition, with four markers tying the drawing to the fields: who may do the steps, the Approved transition, Changes requested back to Implement with feedback, and the escalation when the Specification needs a change. Two more definitions use the same fields: the three-step plan-execute-review sample and the standard Specification workflow, whose waiting step runs a Task workflow for each Task. Teams write their own workflows in .nevo/definitions/workflow/.',
      svg: svg.join(''),
      html: html.join(''),
      background,
    }),
  };
}

const slideYaml = [
  ['- id: review', 1],
  ['  executors: [agent, human]', 1],
  ['  transitions:'],
  ['    - label: Approved', 2],
  ['      to: { terminal: completed }'],
  ['    - label: Changes requested', 3],
  ['      to: { step: implement }'],
  ['      feedback: required', 3],
  ['    - label: The Specification needs a change', 4],
  ['      to: { step: implement }'],
  ['      escalate: true', 4],
];

/** A full 1920 × 1080 slide: one message, You define every step in YAML. */
export function workflowRangeSlide(kit, { theme = 'light', logo = true } = {}) {
  const t = diagramTheme(kit, theme);
  const W = 1920;
  const H = 1080;
  const M = 64;
  const svg = [];
  const html = [];
  const small = `font-size:28px;line-height:38px;color:${t.muted}`;
  const strong = (value) => `<b style="font-weight:600;color:${t.text}">${text(value)}</b>`;
  const back = { colour: t.muted, width: 2.5, dash: '10 8', head: 'back' };
  const escape = { ...back, colour: t.edge, head: 'edge' };
  const main = { colour: t.main, width: 5, head: 'main' };
  const titleStyle = 'font-size:32px;line-height:40px;font-weight:600;letter-spacing:-.01em';
  const size = 40;

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, edge: t.edge }, 18)}</defs>`);

  html.push(
    block(
      M,
      M - 6,
      1600,
      `<p style="margin:0;font-size:72px;line-height:80px;font-weight:600;letter-spacing:-.03em">You define every step in YAML</p>
<p style="margin:16px 0 0;font-size:32px;line-height:44px;color:${t.muted}">Who may do it, results, transitions, returns and escalation. Teams shape the workflow to their process.</p>`,
    ),
  );
  if (logo) {
    html.push(
      `<div style="position:absolute;right:${M}px;top:${M + 6}px">${kit.logo(t.dark ? 'horizontal-colour-on-dark' : 'horizontal-colour-on-light', { height: 36 })}</div>`,
    );
  }

  const box = (x, y, w, hgt) =>
    svg.push(
      `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${hgt - 2}" rx="12" fill="${t.surface}" stroke="${t.strong}" stroke-width="2"/>`,
    );
  const centred = (x, y, w, hgt, value) =>
    html.push(
      block(
        x,
        y,
        w,
        value,
        `${titleStyle};height:${hgt}px;display:flex;align-items:center;justify-content:center`,
      ),
    );

  // The workflow.
  html.push(
    block(
      M,
      296,
      860,
      `<span style="font-size:36px;line-height:44px;font-weight:600;letter-spacing:-.015em">Standard Task workflow</span>`,
    ),
  );
  html.push(block(M, 344, 860, 'task-standard.yaml', `${small};color:${t.text};font-weight:500`));

  const y = 500;
  const hh = 84;
  const mid = y + hh / 2;
  const impl = { x: M, w: 250 };
  const review = { x: 394, w: 230 };
  const done = { x: 704, w: 220 };
  box(impl.x, y, impl.w, hh);
  box(review.x, y, review.w, hh);
  centred(impl.x, y, impl.w, hh, 'Implement');
  centred(review.x, y, review.w, hh, 'Review');
  svg.push(stroke(t, `M${impl.x + impl.w},${mid} L${review.x - 3},${mid}`, main));
  svg.push(stroke(t, `M${review.x + review.w},${mid} L${done.x - 3},${mid}`, main));
  svg.push(
    `<rect x="${done.x + 1.5}" y="${y + 6}" width="${done.w - 3}" height="${hh - 12}" rx="${(hh - 12) / 2}" fill="none" stroke="${t.edge}" stroke-width="3"/>`,
  );
  centred(done.x, y + 6, done.w, hh - 12, 'Completed');

  // Who may do the steps.
  svg.push(
    stroke(
      t,
      `M${impl.x},${y - 14} L${impl.x},${y - 22} L${review.x + review.w},${y - 22} L${review.x + review.w},${y - 14}`,
      {
        colour: t.strong,
        width: 1.5,
      },
    ),
  );
  html.push(
    block(
      M,
      y - 66,
      600,
      `<span style="${small};color:${t.text};font-weight:600">Agent or person</span>`,
    ),
  );
  html.push(block(review.x + review.w - 20, y - 20, size, badge(t, 1, size)));
  html.push(block(review.x + review.w + 22, mid - 70, size, badge(t, 2, size)));

  const bottom = y + hh;
  const innerY = bottom + 56;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [review.x + 50, bottom],
          [review.x + 50, innerY],
          [impl.x + 190, innerY],
          [impl.x + 190, bottom + 3],
        ],
        14,
      ),
      back,
    ),
  );
  html.push(
    block(
      M + 90,
      innerY + 10,
      360,
      `${badge(t, 3, 32, true)}${strong('Changes requested')}`,
      small,
    ),
  );
  const outerY = bottom + 140;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [review.x + 170, bottom],
          [review.x + 170, outerY],
          [impl.x + 60, outerY],
          [impl.x + 60, bottom + 3],
        ],
        14,
      ),
      escape,
    ),
  );
  html.push(
    block(
      M,
      outerY + 12,
      860,
      `${badge(t, 4, 32, true)}${strong('The Specification needs a change')}`,
      small,
    ),
  );

  // The YAML.
  const panelX = 1000;
  html.push(
    block(
      panelX,
      296,
      856,
      `<span style="font-size:36px;line-height:44px;font-weight:600;letter-spacing:-.015em">The definition</span>`,
    ),
  );
  html.push(
    yamlPanel(t, slideYaml, { x: panelX, y: 364, w: 856, font: 28, lineH: 42, size, radius: 14 })
      .html,
  );

  html.push(
    block(
      M,
      904,
      1700,
      'The installed standard workflows are examples. Teams can edit them or write their own.',
      `font-size:32px;line-height:44px;color:${t.text}`,
    ),
  );

  // Key.
  const keyY = H - M - 38;
  const key = (x, sample, value) => {
    svg.push(sample(x, keyY + 19));
    html.push(block(x + 100, keyY, 520, text(value), `${small};color:${t.text}`));
  };

  key(M, (x, yy) => stroke(t, `M${x},${yy} L${x + 80},${yy}`, main), 'Main path');
  key(
    M + 380,
    (x, yy) => stroke(t, `M${x},${yy} L${x + 80},${yy}`, back),
    'Returns (with feedback)',
  );
  key(M + 920, (x, yy) => stroke(t, `M${x},${yy} L${x + 80},${yy}`, escape), 'Escalation');

  return {
    width: W,
    height: H,
    html: `<div role="img" aria-label="${h('Every step is defined in YAML. The standard Task workflow installed by Nevo SpecFlow: Implement, then Review, then Completed. Review can send the Task back to Implement with feedback, or escalate because the Specification needs a change. Each of these is a field in the YAML definition: executors, transitions, feedback and escalate. Teams shape the workflow to their process.')}" style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${t.ground};color:${t.text};font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1,'ss03' 1">
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="position:absolute;inset:0" aria-hidden="true">${svg.join('')}</svg>
<div aria-hidden="true">${html.join('')}</div>
</div>`,
  };
}
