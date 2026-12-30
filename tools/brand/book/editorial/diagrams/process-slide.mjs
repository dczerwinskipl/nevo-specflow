// Presentation slide (1920 × 1080). Its message is that workflows are defined per repository; the
// diagram is the example SpecFlow installs. It shows the same Specification and Task workflows as the
// documentation diagram, for engineering team leads on a large screen. The Specification steps
// read top to bottom; the Task workflow opens to the right of the waiting step. It leaves out the
// owner's returns, results and executor detail per step, and keeps every path the definitions
// declare between steps: the main path, both "Changes requested" returns and the escalation.
import { block, diagramTheme, elbow, markers, stroke, text } from './theme.mjs';
import { h } from '../kit.mjs';

const W = 1920;
const H = 1080;
const M = 64;

const STEP = { x: 648, w: 488, h: 80, gap: 40, y: 64 };
const stepY = (index) => STEP.y + index * (STEP.h + STEP.gap);
const stepMid = (index) => stepY(index) + STEP.h / 2;
const right = STEP.x + STEP.w;

const steps = [
  'Gather requirements',
  'Write the Specification',
  'Design the solution',
  'Break the solution down',
  'Review the breakdown',
  'Waiting for Tasks',
  'Acceptance',
];

/**
 * A full slide with headline and diagram. Options: `theme` 'light' | 'dark'; `logo` (default
 * true) puts the horizontal logo in the lower left corner.
 */
export function processSlide(kit, { theme = 'light', logo = true } = {}) {
  const t = diagramTheme(kit, theme);
  const svg = [];
  const html = [];
  const back = { colour: t.muted, width: 3, dash: '10 8', head: 'back' };
  const label = (x, y, width, value, style = '') =>
    html.push(
      block(x, y, width, value, `font-size:26px;line-height:34px;color:${t.muted};${style}`),
    );
  const strong = (value) => `<b style="font-weight:600;color:${t.text}">${text(value)}</b>`;

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, edge: t.edge }, 20)}</defs>`);

  // Headline column.
  html.push(
    block(
      M,
      M - 4,
      560,
      `<p style="margin:0;font-size:58px;line-height:64px;font-weight:600;letter-spacing:-.03em">Workflows are defined in your repository</p>
<p style="margin:32px 0 0;width:520px;font-size:30px;line-height:42px;color:${t.muted}">This is the standard workflow SpecFlow installs as a starting point. Each team can change the steps, who does them and where each result leads, or write its own.</p>
<p style="margin:32px 0 0;font-size:22px;line-height:30px;color:${t.muted}">From specification-standard.yaml</p>
<pre style="margin:10px 0 0;padding:18px 22px;width:520px;box-sizing:border-box;border-radius:10px;background:${t.quiet};color:${t.text};font-family:ui-monospace,Consolas,monospace;font-size:24px;line-height:34px">- id: acceptance
  title: Acceptance
  executors: [human]</pre>`,
    ),
  );

  // Key, at the foot of the headline column.
  const keyY = H - M - 150;
  svg.push(
    stroke(t, `M${M},${keyY + 17} L${M + 56},${keyY + 17}`, {
      colour: t.main,
      width: 5,
      head: 'main',
    }),
  );
  label(M + 76, keyY, 400, 'Main path', `color:${t.text}`);
  svg.push(stroke(t, `M${M},${keyY + 67} L${M + 56},${keyY + 67}`, back));
  label(M + 76, keyY + 50, 400, 'Back, with feedback', `color:${t.text}`);

  // Specification steps, top to bottom.
  steps.forEach((title, index) => {
    const y = stepY(index);
    const wait = index === 5;
    const owner = index === 6;
    svg.push(
      `<rect x="${STEP.x + 1}" y="${y + 1}" width="${STEP.w - 2}" height="${STEP.h - 2}" rx="12" fill="${wait ? t.quiet : t.surface}" stroke="${owner ? t.edge : t.strong}" stroke-width="${owner ? 3 : 2}"${wait ? ' stroke-dasharray="8 6"' : ''}/>`,
    );
    html.push(
      block(
        STEP.x + 28,
        y + 20,
        STEP.w - 48,
        `<span style="color:${t.muted};font-weight:500;font-variant-numeric:tabular-nums;margin-right:18px">${String(index + 1).padStart(2, '0')}</span>${text(title)}${owner ? `<span style="float:right;color:${t.muted};font-weight:500">Person</span>` : ''}`,
        'font-size:32px;line-height:40px;font-weight:600;letter-spacing:-.015em',
      ),
    );
    const next = index < steps.length - 1 ? stepY(index + 1) : stepY(7);
    svg.push(
      stroke(t, `M${STEP.x + STEP.w / 2},${y + STEP.h} L${STEP.x + STEP.w / 2},${next - 2}`, {
        colour: t.main,
        width: 5,
        head: 'main',
      }),
    );
  });

  // End state, outlined.
  const endW = 260;
  const endY = stepY(7);
  svg.push(
    `<rect x="${STEP.x + (STEP.w - endW) / 2 + 1.5}" y="${endY + 1.5}" width="${endW - 3}" height="${STEP.h - 3}" rx="${(STEP.h - 3) / 2}" fill="none" stroke="${t.edge}" stroke-width="3"/>`,
  );
  html.push(
    block(
      STEP.x + (STEP.w - endW) / 2,
      endY + 20,
      endW,
      'Completed',
      'text-align:center;font-size:32px;line-height:40px;font-weight:600',
    ),
  );

  // Review the breakdown → Break the solution down.
  const loopX = right + 40;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [right, stepMid(4)],
          [loopX, stepMid(4)],
          [loopX, stepMid(3) + 16],
          [right + 3, stepMid(3) + 16],
        ],
        12,
      ),
      back,
    ),
  );
  label(loopX + 20, stepMid(3) + 30, 360, strong('Changes requested'));

  // The Task workflow, beside the waiting step.
  const TASK = { y: stepMid(5) - 48, h: 96, implementX: 1208, reviewX: 1448, w: 200 };
  const taskMid = TASK.y + TASK.h / 2;
  svg.push(
    // Not a step of the Specification: the waiting step runs the Task workflow.
    stroke(t, `M${right},${stepMid(5)} L${TASK.implementX - 2},${taskMid}`, {
      colour: t.edge,
      width: 2.5,
      head: 'edge',
    }),
  );
  html.push(
    block(
      TASK.implementX,
      TASK.y - 52,
      260,
      'Each Task',
      'font-size:26px;line-height:34px;font-weight:600',
    ),
  );
  const taskBox = (x, title) => {
    svg.push(
      `<rect x="${x + 1}" y="${TASK.y + 1}" width="${TASK.w - 2}" height="${TASK.h - 2}" rx="12" fill="${t.surface}" stroke="${t.strong}" stroke-width="2"/>`,
    );
    html.push(
      block(
        x,
        TASK.y + 29,
        TASK.w,
        text(title),
        'text-align:center;font-size:30px;line-height:38px;font-weight:600',
      ),
    );
  };

  taskBox(TASK.implementX, 'Implement');
  taskBox(TASK.reviewX, 'Review');
  svg.push(
    stroke(t, `M${TASK.implementX + TASK.w},${taskMid} L${TASK.reviewX - 2},${taskMid}`, {
      colour: t.main,
      width: 5,
      head: 'main',
    }),
  );
  // A Task that passes review is done.
  const doneW = 168;
  const doneX = W - M - doneW;
  svg.push(
    stroke(t, `M${TASK.reviewX + TASK.w},${taskMid} L${doneX - 2},${taskMid}`, {
      colour: t.main,
      width: 5,
      head: 'main',
    }),
  );
  svg.push(
    `<rect x="${doneX + 1.5}" y="${taskMid - 38.5}" width="${doneW - 3}" height="77" rx="38.5" fill="none" stroke="${t.edge}" stroke-width="3"/>`,
  );
  html.push(
    block(
      doneX,
      taskMid - 18,
      doneW,
      'Completed',
      'text-align:center;font-size:26px;line-height:36px;font-weight:600',
    ),
  );

  // Review → Implement.
  const taskLoopY = TASK.y + TASK.h + 52;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [TASK.reviewX + 36, TASK.y + TASK.h],
          [TASK.reviewX + 36, taskLoopY],
          [TASK.implementX + TASK.w / 2, taskLoopY],
          [TASK.implementX + TASK.w / 2, TASK.y + TASK.h + 3],
        ],
        12,
      ),
      back,
    ),
  );
  label(TASK.implementX, taskLoopY + 14, 300, strong('Changes requested'));

  // Escalation: Review → Break the solution down; the owner starts that step.
  const escX = TASK.reviewX + TASK.w - 48;
  const escY = stepMid(3) - 16;
  svg.push(
    stroke(
      t,
      elbow(
        [
          [escX, TASK.y],
          [escX, escY],
          [right + 3, escY],
        ],
        12,
      ),
      { ...back, colour: t.edge, head: 'edge' },
    ),
  );
  label(
    right + 40,
    escY - 116,
    W - M - right - 40,
    `${strong('A Task needs a Specification change')}<br>The Specification goes back to the breakdown, and the owner starts that step.`,
  );

  if (logo) {
    html.push(
      `<div style="position:absolute;left:${M}px;bottom:${M}px">${kit.logo(t.dark ? 'horizontal-colour-on-dark' : 'horizontal-colour-on-light', { height: 36 })}</div>`,
    );
  }

  return {
    width: W,
    height: H,
    html: `<div role="img" aria-label="${h('Workflows are defined in the Git repository. Example: the standard Specification workflow SpecFlow installs, seven steps from Gather requirements to Acceptance by a person. While the Specification waits for its Tasks, each Task runs the standard Task workflow, Implement then Review; in this definition review can request changes or send the Specification back to the breakdown.')}" style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${t.ground};color:${t.text};font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:'cv11' 1,'ss03' 1">
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="position:absolute;inset:0" aria-hidden="true">${svg.join('')}</svg>
<div aria-hidden="true">${html.join('')}</div>
</div>`,
  };
}
