// What a team can configure: one workflow, the standard Task workflow installed by Nevo SpecFlow
// (.nevo/definitions/workflow/task-standard.yaml), drawn with numbered callouts that point from
// each visual element to the YAML field that defines it. The sample plan-execute-review.yaml and
// the standard Specification workflow appear only as other examples of what a definition can look
// like. Message: every step, who may do it, results, transitions, returns and escalation are
// defined in YAML, and teams shape the workflow to their process.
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
  ['        feedback: required', 3],
  ['        continuation: auto'],
  ['      - label: The Specification needs a change'],
  ['        to: { step: implement }'],
  ['        feedback: required'],
  ['        escalate: true', 4],
  ['returns:', 5],
  ['  - step: implement', 5],
  ['    label: Back to implementation'],
];

const fieldList = [
  [1, 'Steps and who may do them', 'steps  executors'],
  [2, 'Results and transitions', 'transitions  result  to'],
  [3, 'Feedback and continuation', 'feedback  continuation'],
  [4, 'Escalation to the Specification', 'escalate'],
  [5, 'Returns the owner may use', 'returns'],
];

const sampleSteps = ['Plan', 'Execute', 'Review'];

/** The book page: fragment 1344 × 740 inside the standard padding. */
function drawBook(t) {
  const W = 1344;
  const H = 740;
  const svg = [];
  const html = [];
  const small = `font-size:13px;line-height:18px;color:${t.muted}`;
  const strong = (value) => `<b style="font-weight:600;color:${t.text}">${text(value)}</b>`;
  const file = (value) => `<span style="color:${t.text};font-weight:500">${text(value)}</span>`;
  const back = { colour: t.muted, width: 1.5, dash: '6 5', head: 'back' };
  const escape = { ...back, colour: t.edge, head: 'edge' };
  const main = { colour: t.main, width: 3, head: 'main' };
  const titleStyle = 'font-size:18px;line-height:23px;font-weight:600;letter-spacing:-.01em';

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, edge: t.edge })}</defs>`);

  const heading = (x, y, w, title, detail) =>
    html.push(
      block(
        x,
        y,
        w,
        `<span style="font-size:20px;line-height:26px;font-weight:600;letter-spacing:-.015em">${text(title)}</span><span style="${small};margin-left:12px">${detail}</span>`,
      ),
    );
  const box = (x, y, w, hgt, { wait = false, focus = false } = {}) =>
    svg.push(
      `<rect x="${x + 0.75}" y="${y + 0.75}" width="${w - 1.5}" height="${hgt - 1.5}" rx="10" fill="${wait ? t.quiet : t.surface}" stroke="${focus ? t.edge : t.strong}" stroke-width="${focus ? 2 : 1.25}"${wait ? ' stroke-dasharray="5 4"' : ''}/>`,
    );
  const caption = (x, y, w, value, style = '') =>
    html.push(block(x, y, w, value, `${small};${style}`));
  const centred = (x, y, w, hgt, value, style) =>
    html.push(
      block(
        x,
        y,
        w,
        value,
        `${style};height:${hgt}px;display:flex;align-items:center;justify-content:center`,
      ),
    );
  const pill = (x, y, w, hgt) => {
    svg.push(
      `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${hgt - 2}" rx="${(hgt - 2) / 2}" fill="none" stroke="${t.edge}" stroke-width="2"/>`,
    );
    centred(x, y, w, hgt, 'Completed', `${titleStyle};font-size:16px`);
  };

  // One workflow, annotated.
  heading(0, 0, 640, 'Standard Task workflow', file('task-standard.yaml'));
  const y = 120;
  const hh = 64;
  const mid = y + hh / 2;
  const impl = { x: 0, w: 180 };
  const review = { x: 240, w: 180 };
  box(impl.x, y, impl.w, hh);
  box(review.x, y, review.w, hh);
  centred(impl.x, y, impl.w, hh, 'Implement', titleStyle);
  centred(review.x, y, review.w, hh, 'Review', titleStyle);
  svg.push(stroke(t, `M${impl.x + impl.w},${mid} L${review.x - 2},${mid}`, main));
  svg.push(stroke(t, `M${review.x + review.w},${mid} L${478},${mid}`, main));
  pill(480, y + 4, 150, hh - 8);

  // Who may do the steps.
  svg.push(
    stroke(
      t,
      `M0,${y - 14} L0,${y - 20} L${review.x + review.w},${y - 20} L${review.x + review.w},${y - 14}`,
      {
        colour: t.strong,
        width: 1,
      },
    ),
  );
  html.push(
    block(
      0,
      y - 50,
      420,
      `<span style="font-size:14px;line-height:20px;font-weight:600">Agent or person</span><span style="${small};margin-left:8px">either may do these steps</span>`,
    ),
  );

  // Callouts 1 and 2 on the step and its result.
  html.push(block(review.x + review.w - 13, y - 11, 22, badge(t, 1, 22)));
  html.push(block(review.x + review.w + 19, mid - 36, 22, badge(t, 2, 22)));

  // Returns with feedback, then the escalation, nested so the two never cross.
  const bottom = y + hh;
  const innerY = bottom + 30;
  svg.push(
    stroke(
      t,
      elbow([
        [review.x + 40, bottom],
        [review.x + 40, innerY],
        [90, innerY],
        [90, bottom + 3],
      ]),
      back,
    ),
  );
  caption(
    100,
    innerY + 8,
    220,
    `${badge(t, 3, 20, true)}${strong('Changes requested')}<br><span style="margin-left:28px">Feedback required</span>`,
  );
  const outerY = bottom + 88;
  svg.push(
    stroke(
      t,
      elbow([
        [review.x + 140, bottom],
        [review.x + 140, outerY],
        [30, outerY],
        [30, bottom + 3],
      ]),
      escape,
    ),
  );
  caption(
    0,
    outerY + 8,
    500,
    `${badge(t, 4, 20, true)}${strong('The Specification needs a change')}<br><span style="margin-left:28px">Back to Implement with feedback. The Task is put on hold.</span>`,
  );

  // What each callout means.
  const listY = 372;
  html.push(
    block(
      0,
      listY - 36,
      640,
      '<span style="font-size:14px;line-height:20px;font-weight:600;letter-spacing:.06em;text-transform:uppercase">What the YAML defines</span>',
    ),
  );
  fieldList.forEach(([n, name, keys], i) => {
    html.push(
      block(
        0,
        listY + i * 34,
        640,
        `${badge(t, n, 22)}<span style="font-size:16px;line-height:22px;font-weight:600;margin-left:14px;white-space:nowrap">${text(name)}</span><span style="margin-left:14px;font-family:${MONO};font-size:13px;color:${t.muted};white-space:pre">${text(keys)}</span>`,
        'display:flex;align-items:center',
      ),
    );
  });

  // The YAML itself.
  const panelX = 716;
  heading(panelX, 0, 628, 'The definition', 'excerpt');
  html.push(
    yamlPanel(t, bookYaml, { x: panelX, y: 44, w: 628, font: 14, lineH: 22, size: 22, radius: 10 })
      .html,
  );

  // Other definitions use the same fields.
  const rowY = 618;
  svg.push(stroke(t, `M0,${rowY - 44} L${W},${rowY - 44}`, { colour: t.line, width: 1 }));
  html.push(
    block(
      0,
      rowY - 32,
      W,
      `<span style="font-size:16px;line-height:22px;font-weight:600">Other definitions use the same fields</span><span style="${small};margin-left:12px">Teams add, remove and reorder steps, executors, transitions and returns.</span>`,
    ),
  );
  const miniH = 36;
  sampleSteps.forEach((title, i) => {
    const x = i * 140;
    box(x, rowY + 8, 100, miniH);
    centred(x, rowY + 8, 100, miniH, text(title), 'font-size:15px;font-weight:600');
    svg.push(
      stroke(t, `M${x + 100},${rowY + 8 + miniH / 2} L${x + 138},${rowY + 8 + miniH / 2}`, main),
    );
  });
  pill(420, rowY + 8, 120, miniH);
  caption(
    0,
    rowY + 54,
    640,
    `${file('plan-execute-review.yaml')}, a sample: three steps, no Tasks`,
  );
  const minis = [0, 1, 2, 3, 4, 5, 6];
  minis.forEach((i) => {
    const x = panelX + i * 92;
    box(x, rowY + 8, 72, miniH, { wait: i === 5, focus: i === 6 });
    centred(
      x,
      rowY + 8,
      72,
      miniH,
      String(i + 1).padStart(2, '0'),
      `font-size:15px;font-weight:600;color:${t.muted}`,
    );
    if (i < 6) {
      svg.push(
        stroke(t, `M${x + 72},${rowY + 8 + miniH / 2} L${x + 90},${rowY + 8 + miniH / 2}`, main),
      );
    }
  });
  caption(
    panelX,
    rowY + 54,
    628,
    `${file('specification-standard.yaml')}, installed by Nevo SpecFlow: seven steps, each Task runs the Task workflow`,
  );

  // Key.
  const keyY = H - 14;
  const key = (x, sample, value) => {
    svg.push(sample(x, keyY));
    html.push(
      block(x + 48, keyY - 10, 260, text(value), `font-size:14px;line-height:20px;color:${t.text}`),
    );
  };

  key(
    0,
    (x, yy) => stroke(t, `M${x},${yy} L${x + 36},${yy}`, { ...main, width: 2.5 }),
    'Main path',
  );
  key(150, (x, yy) => stroke(t, `M${x},${yy} L${x + 36},${yy}`, back), 'Returns (with feedback)');
  key(380, (x, yy) => stroke(t, `M${x},${yy} L${x + 36},${yy}`, escape), 'Escalation');

  return { svg, html, W, H };
}

/** The book figure: one workflow, with each visual element tied to the YAML that defines it. */
export function workflowRange(kit, { theme = 'light', background = false } = {}) {
  const t = diagramTheme(kit, theme);
  const { svg, html, W, H } = drawBook(t);

  return {
    width: W + 2 * PAD,
    height: H + 2 * PAD,
    title: 'Every part of a workflow is defined in YAML',
    html: fragment(t, {
      width: W,
      height: H,
      label:
        'The standard Task workflow installed by Nevo SpecFlow, annotated with the YAML fields that define it: steps and executors, results and transitions, feedback and continuation, escalation to the Specification, and returns. Other definitions, such as the three-step plan-execute-review sample and the standard Specification workflow, use the same fields. Teams shape the workflow to their process in .nevo/definitions/workflow/.',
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
      'The standard workflows installed by Nevo SpecFlow are one example. Your team can define its own.',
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
    html: `<div role="img" aria-label="${h('You define every step in YAML. The standard Task workflow installed by Nevo SpecFlow: Implement, then Review, then Completed. Review can send the Task back to Implement with feedback, or escalate because the Specification needs a change. Each of these is a field in the YAML definition: executors, transitions, feedback and escalate. Teams shape the workflow to their process.')}" style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${t.ground};color:${t.text};font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1,'ss03' 1">
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="position:absolute;inset:0" aria-hidden="true">${svg.join('')}</svg>
<div aria-hidden="true">${html.join('')}</div>
</div>`,
  };
}
