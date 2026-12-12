// The range of what a team can define: two workflow definitions side by side, drawn with the same
// grammar. (a) is a minimal three-step Specification workflow with no Tasks, the sample file
// samples/workflow/plan-execute-review.yaml (valid under `nevo-specflow definitions validate`).
// (b) is the standard Specification workflow with the standard Task workflow, as installed by
// SpecFlow (.nevo/definitions/workflow/specification-standard.yaml and task-standard.yaml).
// The same engine runs both; only the YAML differs.
import { h } from '../kit.mjs';
import { block, diagramTheme, elbow, fragment, markers, stroke, text } from './theme.mjs';

const yamlExcerpt = `- id: review
  kind: work
  title: Review
  executors: [agent, human]
  archetype: reviewer
  transitions:
    - id: approved
      label: Approved
      result: pass
      to: { terminal: completed }
    - id: changes-requested
      label: Changes requested
      result: fail
      to: { step: execute }
      feedback: required
      continuation: auto`;

const fullSteps = [
  'Gather requirements',
  'Write the Specification',
  'Design the solution',
  'Break the solution down',
  'Review the breakdown',
  'Waiting for Tasks',
  'Acceptance',
];
const minimalSteps = ['Plan', 'Execute', 'Review'];

/** Book page metrics (fragment 1344 × 760) and slide metrics (full 1920 × 1080 slide). */
const book = {
  width: 1344,
  height: 760,
  top: 76,
  rowH: 56,
  gap: 22,
  font: 17,
  small: 13,
  head: 20,
  stroke: 1.25,
  main: 3,
  back: 1.5,
  dash: '6 5',
  marker: 10,
  radius: 10,
  a: { x: 0, w: 220, labelW: 120, yaml: 12, yamlLine: 16, yamlW: 380 },
  keyX: 0,
  divider: 420,
  b: { x: 460, w: 280 },
  task: { implementX: 828, implementW: 160, reviewX: 1024, reviewW: 150, doneX: 1212, doneW: 132 },
};
const slide = {
  width: 1920,
  height: 1080,
  top: 300,
  rowH: 58,
  gap: 24,
  font: 26,
  small: 22,
  head: 32,
  stroke: 2,
  main: 5,
  back: 2.5,
  dash: '10 8',
  marker: 18,
  radius: 12,
  margin: 64,
  a: { x: 64, w: 300, labelW: 170, yaml: 14, yamlLine: 19, yamlW: 480 },
  keyX: 652,
  divider: 604,
  b: { x: 652, w: 440 },
  task: { implementX: 1176, implementW: 220, reviewX: 1444, reviewW: 196, doneX: 1680, doneW: 176 },
};

function draw(kit, t, m) {
  const svg = [];
  const html = [];
  const rowY = (i) => m.top + i * (m.rowH + m.gap);
  const rowMid = (i) => rowY(i) + m.rowH / 2;
  const small = `font-size:${m.small}px;line-height:${Math.round(m.small * 1.4)}px;color:${t.muted}`;
  const strong = (value) => `<b style="font-weight:600;color:${t.text}">${text(value)}</b>`;
  const back = { colour: t.muted, width: m.back, dash: m.dash, head: 'back' };
  const main = { colour: t.main, width: m.main, head: 'main' };
  const titleStyle = `font-size:${m.font}px;line-height:${Math.round(m.font * 1.25)}px;font-weight:600;letter-spacing:-.01em`;
  const labelH = Math.round(m.small * 1.4);

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, edge: t.edge }, m.marker)}</defs>`);

  const box = (x, y, w, { wait = false, focus = false } = {}) =>
    svg.push(
      `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${m.rowH - 2}" rx="${m.radius}" fill="${wait ? t.quiet : t.surface}" stroke="${focus ? t.edge : t.strong}" stroke-width="${focus ? m.stroke * 1.6 : m.stroke}"${wait ? ` stroke-dasharray="${m.dash}"` : ''}/>`,
    );
  const step = (x, y, w, number, title, { right, ...options } = {}) => {
    box(x, y, w, options);
    const pad = Math.round(m.font * 0.9);
    html.push(
      block(
        x + pad,
        y + (m.rowH - m.font * 1.25) / 2,
        w - pad * 2,
        `${number ? `<span style="color:${t.muted};font-weight:500;font-variant-numeric:tabular-nums;margin-right:${Math.round(m.font * 0.6)}px">${number}</span>` : ''}${text(title)}${right ? `<span style="float:right;color:${t.muted};font-weight:500">${text(right)}</span>` : ''}`,
        titleStyle,
      ),
    );
  };

  const end = (cx, y, w) => {
    svg.push(
      `<rect x="${cx - w / 2 + 1.5}" y="${y + 1.5}" width="${w - 3}" height="${m.rowH - 3}" rx="${(m.rowH - 3) / 2}" fill="none" stroke="${t.edge}" stroke-width="${m.stroke * 1.6}"/>`,
    );
    html.push(
      block(
        cx - w / 2,
        y + (m.rowH - m.font * 1.25) / 2,
        w,
        'Completed',
        `${titleStyle};text-align:center`,
      ),
    );
  };

  const down = (x, i) =>
    svg.push(stroke(t, `M${x},${rowY(i) + m.rowH} L${x},${rowY(i + 1) - 2}`, main));
  const header = (x, w, title, detail) =>
    html.push(
      block(
        x,
        m.top - m.head * 1.25 - labelH - 22,
        w,
        `<p style="margin:0;font-size:${m.head}px;line-height:${Math.round(m.head * 1.25)}px;font-weight:600;letter-spacing:-.015em">${text(title)}</p><p style="margin:4px 0 0;${small}">${detail}</p>`,
      ),
    );
  const file = (value) => `<span style="color:${t.text};font-weight:500">${text(value)}</span>`;

  // (a) Minimal: three steps, no Tasks.
  const A = m.a;
  header(
    A.x,
    m.divider - A.x - 24,
    'Three steps, no Tasks',
    `${file('plan-execute-review.yaml')}, a sample`,
  );
  minimalSteps.forEach((title, i) => {
    step(A.x, rowY(i), A.w, String(i + 1).padStart(2, '0'), title);
    down(A.x + A.w / 2, i);
  });
  end(A.x + A.w / 2, rowY(3), Math.min(A.w, m.font * 7.6));
  const aLoop = A.x + A.w + m.gap;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [A.x + A.w, rowMid(2)],
          [aLoop, rowMid(2)],
          [aLoop, rowMid(1)],
          [A.x + A.w + 3, rowMid(1)],
        ],
        m.radius,
      ),
      back,
    ),
  );
  html.push(
    block(aLoop + 12, rowMid(1) + m.rowH * 0.3, A.labelW, strong('Changes requested'), small),
  );

  // A real excerpt of the file: the review step with its two results.
  const yamlTop = rowY(4) + 8;
  html.push(block(A.x, yamlTop, A.yamlW, `From ${file('plan-execute-review.yaml')}`, small));
  html.push(
    `<pre style="position:absolute;left:${A.x}px;top:${yamlTop + labelH + 8}px;width:${A.yamlW}px;box-sizing:border-box;margin:0;padding:${Math.round(A.yaml * 1.1)}px ${Math.round(A.yaml * 1.3)}px;border-radius:${m.radius}px;background:${t.quiet};color:${t.text};font-family:ui-monospace,Consolas,monospace;font-size:${A.yaml}px;line-height:${A.yamlLine}px">${h(yamlExcerpt)}</pre>`,
  );

  svg.push(
    stroke(
      t,
      `M${m.divider},${m.top - m.head * 1.25 - labelH - 22} L${m.divider},${rowY(7) + m.rowH}`,
      {
        colour: t.line,
        width: 1,
      },
    ),
  );

  // (b) The standard Specification workflow with its Tasks.
  const B = m.b;
  const T = m.task;
  header(
    B.x,
    m.width - B.x - (m.margin ?? 0),
    'Specification and Tasks',
    `${file('specification-standard.yaml')} and ${file('task-standard.yaml')}, installed by SpecFlow`,
  );
  fullSteps.forEach((title, i) => {
    step(B.x, rowY(i), B.w, String(i + 1).padStart(2, '0'), title, {
      wait: i === 5,
      focus: i === 6,
      right: i === 6 ? 'Person' : undefined,
    });
    down(B.x + B.w / 2, i);
  });
  end(B.x + B.w / 2, rowY(7), Math.min(B.w, m.font * 7.6));

  const bRight = B.x + B.w;
  const bLoop = bRight + m.gap + 4;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [bRight, rowMid(4)],
          [bLoop, rowMid(4)],
          [bLoop, rowMid(3) + m.rowH * 0.18],
          [bRight + 3, rowMid(3) + m.rowH * 0.18],
        ],
        m.radius,
      ),
      back,
    ),
  );
  html.push(block(bLoop + 12, rowY(4) - labelH / 2 - 2, 260, strong('Changes requested'), small));

  // Each Task runs its own workflow, beside the waiting step.
  const taskY = rowY(5);
  const taskMid = rowMid(5);
  svg.push(
    stroke(t, `M${bRight},${taskMid} L${T.implementX - 2},${taskMid}`, {
      colour: t.edge,
      width: m.back,
      head: 'edge',
    }),
  );
  html.push(
    block(
      T.implementX,
      taskY - labelH - 10,
      T.reviewX + T.reviewW - 60 - T.implementX,
      `${strong('Each Task')}`,
      small,
    ),
  );
  step(T.implementX, taskY, T.implementW, '', 'Implement');
  step(T.reviewX, taskY, T.reviewW, '', 'Review');
  svg.push(
    stroke(t, `M${T.implementX + T.implementW},${taskMid} L${T.reviewX - 2},${taskMid}`, main),
  );
  svg.push(stroke(t, `M${T.reviewX + T.reviewW},${taskMid} L${T.doneX - 2},${taskMid}`, main));
  end(T.doneX + T.doneW / 2, taskY, T.doneW);
  const taskLoopY = taskY + m.rowH + m.gap;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [T.reviewX + m.rowH * 0.5, taskY + m.rowH],
          [T.reviewX + m.rowH * 0.5, taskLoopY],
          [T.implementX + T.implementW / 2, taskLoopY],
          [T.implementX + T.implementW / 2, taskY + m.rowH + 3],
        ],
        m.radius,
      ),
      back,
    ),
  );
  html.push(block(T.implementX, taskLoopY + 8, 320, strong('Changes requested'), small));

  // Escalation: a Task's review sends the Specification back to the breakdown.
  const escX = T.reviewX + T.reviewW - m.rowH * 0.5;
  const escY = rowMid(3) - m.rowH * 0.18;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [escX, taskY],
          [escX, escY],
          [bRight + 3, escY],
        ],
        m.radius,
      ),
      { ...back, colour: t.edge, head: 'edge' },
    ),
  );
  html.push(
    block(
      bLoop + 12,
      escY - labelH * 2 - 10,
      m.width - (m.margin ?? 0) - bLoop - 12,
      `${strong('A Task needs a Specification change')}<br>Back to the breakdown; the owner starts it`,
      small,
    ),
  );

  // Key.
  const keyY = m.height - (m.margin ?? 0) - labelH;
  const keyItem = (x, sample, value) => {
    svg.push(sample(x, keyY + labelH / 2));
    html.push(block(x + m.small * 3.4, keyY, 420, text(value), `${small};color:${t.text}`));
  };

  const len = m.small * 2.6;
  keyItem(m.keyX, (x, y) => stroke(t, `M${x},${y} L${x + len},${y}`, main), 'Main path');
  keyItem(
    m.keyX + m.small * 13,
    (x, y) => stroke(t, `M${x},${y} L${x + len},${y}`, back),
    'Back, with feedback',
  );

  return { svg, html };
}

/** The book figure: two definitions side by side. Options: `theme`, `background`. */
export function workflowRange(kit, { theme = 'light', background = false } = {}) {
  const t = diagramTheme(kit, theme);
  const { svg, html } = draw(kit, t, book);

  return {
    width: book.width,
    height: book.height,
    title: 'Two workflow definitions run by the same engine',
    html: fragment(t, {
      width: book.width,
      height: book.height,
      label:
        'Two workflow definitions side by side. A minimal one with three steps, Plan, Execute and Review, and no Tasks. The standard Specification workflow with seven steps, where each Task runs its own Implement and Review workflow. The same engine runs both; the team defines the steps in YAML files in .nevo/definitions/workflow/.',
      svg: svg.join(''),
      html: html.join(''),
      background,
    }),
  };
}

/** A full 1920 × 1080 slide with headline and the same comparison. Options: `theme`, `logo`. */
export function workflowRangeSlide(kit, { theme = 'light', logo = true } = {}) {
  const t = diagramTheme(kit, theme);
  const { svg, html } = draw(kit, t, slide);
  const { width: W, height: H, margin: M } = slide;

  html.push(
    block(
      M,
      M - 6,
      1300,
      `<p style="margin:0;font-size:58px;line-height:66px;font-weight:600;letter-spacing:-.03em">Each team defines its own workflow</p>
<p style="margin:14px 0 0;font-size:28px;line-height:38px;color:${t.muted}">Both are YAML files in <span style="color:${t.text};font-weight:500">.nevo/definitions/workflow/</span>. The same engine runs either one.</p>`,
    ),
  );
  if (logo) {
    html.push(
      `<div style="position:absolute;right:${M}px;top:${M + 6}px">${kit.logo(t.dark ? 'horizontal-colour-on-dark' : 'horizontal-colour-on-light', { height: 36 })}</div>`,
    );
  }

  return {
    width: W,
    height: H,
    html: `<div role="img" aria-label="${h('Each team defines its own workflow. Left: a three-step workflow, Plan, Execute, Review, with no Tasks. Right: the standard Specification workflow, where each Task runs its own Implement and Review workflow. Both are YAML files in .nevo/definitions/workflow/, run by the same engine.')}" style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${t.ground};color:${t.text};font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1,'ss03' 1">
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="position:absolute;inset:0" aria-hidden="true">${svg.join('')}</svg>
<div aria-hidden="true">${html.join('')}</div>
</div>`,
  };
}
