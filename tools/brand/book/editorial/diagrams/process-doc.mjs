// Documentation diagram, framed as an example: SpecFlow runs whatever workflows a repository
// defines, and this draws the two it installs as starting points, the standard Specification
// workflow with the standard Task workflow that runs inside its waiting step. Read from
// .nevo/definitions/workflow/specification-standard.yaml and task-standard.yaml; the notes on owner
// starts, holds and returns come from docs/architecture/workflow.
//
// Encoding, each fact once:
// - the main path is the only Nevo Blue line;
// - a return is a dashed line, and its label says what it carries; an escalation is dashed in ink;
// - who does a step is a bracket above the steps, not a badge in every box;
// - step shapes follow their role: work steps are outlined boxes, the step where the Engine waits
//   is a dashed tinted box, the person-only step has a heavy outline, end states are pills.
import { block, diagramTheme, elbow, fragment, markers, PAD, stroke, text } from './theme.mjs';

export const processDocumentationSize = { width: 1296, height: 624 };

const ROW = { y: 72, h: 120 };
const stepBottom = ROW.y + ROW.h;
const mid = ROW.y + ROW.h / 2;
const END = { x: 1184, w: 112 };

const specSteps = [
  { x: 0, w: 140, title: 'Gather requirements', result: 'Requirements agreed' },
  { x: 164, w: 140, title: 'Write the Specification', result: 'Specification written' },
  { x: 328, w: 140, title: 'Design the solution', result: 'Solution designed' },
  { x: 492, w: 140, title: 'Break the solution down', result: 'Breakdown proposed' },
  { x: 656, w: 140, title: 'Review the breakdown', result: 'Breakdown approved' },
  { x: 820, w: 160, title: 'Waiting for Tasks', result: 'All Tasks finished', wait: true },
  { x: 1004, w: 156, title: 'Acceptance', result: 'Specification accepted', person: true },
];

const TASK = { y: 412, h: 72, implementX: 616, reviewX: 896, w: 200 };

/**
 * The Specification and Task workflows for the book's Diagrams page.
 * Options: `theme` 'light' | 'dark'; `background` paints the ground (Paper or Night) behind it.
 */
export function processDocumentation(kit, { theme = 'light', background = false } = {}) {
  const t = diagramTheme(kit, theme);
  const { width: W, height: H } = processDocumentationSize;
  const svg = [];
  const html = [];

  const small = `font-size:13px;line-height:18px;color:${t.muted}`;
  const strong = (value) => `<b style="font-weight:600;color:${t.text}">${text(value)}</b>`;
  const label = (x, y, width, value, style = '') =>
    html.push(block(x, y, width, value, `${small};${style}`));
  const eyebrow = (x, y, name, detail) =>
    html.push(
      block(
        x,
        y,
        640,
        `<span style="font-size:13px;line-height:18px;font-weight:600;letter-spacing:.06em;text-transform:uppercase">${text(name)}</span><span style="font-size:13px;margin-left:12px;font-family:ui-monospace,Consolas,monospace">${text(detail)}</span>`,
      ),
    );
  const bracket = (x0, x1, y, title, detail) => {
    svg.push(
      stroke(t, `M${x0},${y + 6} L${x0},${y} L${x1},${y} L${x1},${y + 6}`, {
        colour: t.strong,
        width: 1,
      }),
    );
    html.push(
      block(
        x0,
        y - 26,
        Math.max(x1 - x0, 200),
        `<span style="font-size:14px;line-height:20px;font-weight:600">${text(title)}</span>${detail ? `<span style="${small};margin-left:8px">${text(detail)}</span>` : ''}`,
      ),
    );
  };

  const main = { colour: t.main, width: 3, head: 'main' };
  const back = { colour: t.muted, width: 1.5, dash: '6 5', head: 'back' };
  const escape = { ...back, colour: t.edge, head: 'edge' };
  const mainArrow = (x0, x1, y) => svg.push(stroke(t, `M${x0},${y} L${x1 - 2},${y}`, main));

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, edge: t.edge })}</defs>`);

  const endState = (x, cy, width) => {
    svg.push(
      `<rect x="${x + 1}" y="${cy - 26}" width="${width - 2}" height="52" rx="26" fill="none" stroke="${t.edge}" stroke-width="2"/>`,
    );
    html.push(
      block(
        x,
        cy - 11,
        width,
        'Completed',
        'text-align:center;font-size:16px;line-height:22px;font-weight:600',
      ),
    );
  };

  // Specification: who does which step, then the steps on one row, left to right.
  eyebrow(0, 0, 'Specification', 'specification-standard.yaml');
  bracket(0, 796, 52, 'Agent or person', 'either may do these steps');
  bracket(820, 980, 52, 'Engine');
  bracket(1004, 1160, 52, 'Person only');

  specSteps.forEach((step, index) => {
    const { x, w } = step;
    const next = index < specSteps.length - 1 ? specSteps[index + 1].x : END.x;
    mainArrow(x + w, next, mid);
    svg.push(
      `<rect x="${x + (step.person ? 1 : 0.75)}" y="${ROW.y + (step.person ? 1 : 0.75)}" width="${w - (step.person ? 2 : 1.5)}" height="${ROW.h - (step.person ? 2 : 1.5)}" rx="8" fill="${step.wait ? t.quiet : t.surface}" stroke="${step.person ? t.edge : t.strong}" stroke-width="${step.person ? 2 : 1.25}"${step.wait ? ' stroke-dasharray="5 4"' : ''}/>`,
    );
    html.push(
      block(
        x + 12,
        ROW.y + 10,
        w - 20,
        `<p style="margin:0;font-size:12px;line-height:16px;color:${t.muted};font-variant-numeric:tabular-nums">${String(index + 1).padStart(2, '0')}</p>
<p style="margin:2px 0 0;font-size:16px;line-height:20px;font-weight:600;letter-spacing:-.01em">${text(step.title)}</p>`,
      ),
    );
    label(
      x + 12,
      ROW.y + ROW.h - 46,
      w - 16,
      text(step.result),
      `color:${t.text};height:36px;display:flex;align-items:flex-end`,
    );
  });
  endState(END.x, mid, END.w);

  const [, , , breakdown, review, waiting] = specSteps;
  const dropX = waiting.x + 140;

  // Review the breakdown → Break the solution down, with feedback. Label beside its drop.
  const laneA = stepBottom + 32;
  svg.push(
    stroke(
      t,
      elbow([
        [review.x + 24, stepBottom],
        [review.x + 24, laneA],
        [breakdown.x + 116, laneA],
        [breakdown.x + 116, stepBottom + 3],
      ]),
      back,
    ),
  );
  label(review.x + 36, stepBottom + 10, 136, `${strong('Changes requested')}<br>Feedback required`);

  // A Task escalates: the waiting step goes back to the breakdown, where the owner resumes or
  // cancels the held Task.
  const laneB = stepBottom + 80;
  svg.push(
    stroke(
      t,
      elbow([
        [waiting.x + 16, stepBottom],
        [waiting.x + 16, laneB],
        [breakdown.x + 64, laneB],
        [breakdown.x + 64, stepBottom + 3],
      ]),
      escape,
    ),
  );
  label(
    breakdown.x + 76,
    laneB + 10,
    dropX - breakdown.x - 96,
    `${strong('A Task needs a Specification change')}<br>Back to the breakdown. The owner resumes or cancels the held Task there.`,
  );

  // Owner returns (`returns` in the definition): back to steps 1 to 4, once reached.
  const busY = stepBottom + 48;
  const ticks = [70, 234, 398, breakdown.x + 20];
  svg.push(
    stroke(t, `M${ticks[0]},${busY} L${ticks[3]},${busY}`, {
      colour: t.muted,
      width: 1.5,
      dash: '6 5',
    }),
  );
  for (const x of ticks) {
    svg.push(stroke(t, `M${x},${busY} L${x},${stepBottom + 3}`, back));
  }

  label(
    0,
    busY + 12,
    breakdown.x - 8,
    `${strong('Owner returns')}<br>The owner can send the Specification back to any of these steps it has reached, with feedback.`,
  );

  // The Task workflow, run by the waiting step once for every approved Task.
  const taskBracketY = TASK.y - 20;
  svg.push(
    stroke(t, `M${dropX},${stepBottom} L${dropX},${taskBracketY}`, { colour: t.edge, width: 1.5 }),
  );
  svg.push(`<circle cx="${dropX}" cy="${taskBracketY}" r="3.5" fill="${t.edge}"/>`);
  label(
    dropX + 12,
    stepBottom + 14,
    W - dropX - 12,
    'Runs once for each approved Task. The owner starts each Task.',
  );
  eyebrow(TASK.implementX, taskBracketY - 26, 'Task', 'task-standard.yaml');
  html.push(
    block(
      dropX + 14,
      taskBracketY - 27,
      300,
      `<span style="font-size:14px;line-height:20px;font-weight:600">Agent or person</span>`,
    ),
  );
  bracket(TASK.implementX, TASK.reviewX + TASK.w, taskBracketY, '');

  const taskBox = (x, title, result) => {
    svg.push(
      `<rect x="${x + 0.75}" y="${TASK.y + 0.75}" width="${TASK.w - 1.5}" height="${TASK.h - 1.5}" rx="8" fill="${t.surface}" stroke="${t.strong}" stroke-width="1.25"/>`,
    );
    html.push(
      block(
        x + 14,
        TASK.y + 12,
        TASK.w - 24,
        text(title),
        'font-size:16px;line-height:20px;font-weight:600;letter-spacing:-.01em',
      ),
    );
    label(x + 14, TASK.y + TASK.h - 28, TASK.w - 24, text(result), `color:${t.text}`);
  };

  const taskMid = TASK.y + TASK.h / 2;
  mainArrow(TASK.implementX + TASK.w, TASK.reviewX, taskMid);
  mainArrow(TASK.reviewX + TASK.w, END.x, taskMid);
  taskBox(TASK.implementX, 'Implement', 'Implemented');
  taskBox(TASK.reviewX, 'Review', 'Approved');
  endState(END.x, taskMid, END.w);

  // Task returns, nested so they never cross.
  const taskBottom = TASK.y + TASK.h;
  const loopY = taskBottom + 28;
  svg.push(
    stroke(
      t,
      elbow([
        [TASK.reviewX + 40, taskBottom],
        [TASK.reviewX + 40, loopY],
        [TASK.implementX + 160, loopY],
        [TASK.implementX + 160, taskBottom + 3],
      ]),
      back,
    ),
  );
  label(
    TASK.implementX + 160,
    loopY + 8,
    TASK.reviewX + 40 - TASK.implementX - 160,
    `${strong('Changes requested')}<br>Feedback required`,
    'text-align:center',
  );
  const holdY = loopY + 52;
  svg.push(
    stroke(
      t,
      elbow([
        [TASK.reviewX + 160, taskBottom],
        [TASK.reviewX + 160, holdY],
        [TASK.implementX + 40, holdY],
        [TASK.implementX + 40, taskBottom + 3],
      ]),
      escape,
    ),
  );
  label(
    TASK.implementX + 52,
    holdY + 8,
    560,
    `${strong('The Specification needs a change')}<br>Back to Implement with feedback. The Task is put on hold.`,
  );

  // Helper note, outside the flow, in the free space under the owner returns.
  label(
    0,
    TASK.y - 44,
    500,
    `${strong('These are examples.')} Steps, who may do them, results, transitions and returns all come from the definitions in <span style="color:${t.text};font-family:ui-monospace,Consolas,monospace">.nevo/definitions/workflow/</span>. Each team can change them or write its own.`,
    'font-size:14px;line-height:20px',
  );

  // Key: only what the drawing cannot say by itself.
  const keyY = H - 10;
  const key = (x, sample, value, dy = 0) => {
    svg.push(sample(x, keyY + dy));
    label(
      x + 46,
      keyY + dy - 10,
      280,
      text(value),
      `font-size:13px;line-height:20px;color:${t.text}`,
    );
  };

  key(0, (x, y) => stroke(t, `M${x},${y} L${x + 34},${y}`, { ...main, width: 2.5 }), 'Main path');
  key(150, (x, y) => stroke(t, `M${x},${y} L${x + 34},${y}`, back), 'Returns (with feedback)');
  key(380, (x, y) => stroke(t, `M${x},${y} L${x + 34},${y}`, escape), 'Escalation');
  key(
    0,
    (x, y) =>
      `<rect x="${x + 0.75}" y="${y - 8}" width="32" height="16" rx="4" fill="${t.quiet}" stroke="${t.strong}" stroke-width="1.25" stroke-dasharray="4 3"/>`,
    'The Engine waits',
    -30,
  );
  key(
    200,
    (x, y) =>
      `<rect x="${x + 1}" y="${y - 8}" width="32" height="16" rx="4" fill="none" stroke="${t.edge}" stroke-width="2"/>`,
    'Only a person',
    -30,
  );

  return {
    width: W + 2 * PAD,
    height: H + 2 * PAD,
    title: 'Example: the standard Specification and Task workflows',
    html: fragment(t, {
      width: W,
      height: H,
      label:
        'Example of configured workflows: the standard Specification workflow installed by Nevo SpecFlow, with steps Gather requirements, Write the Specification, Design the solution, Break the solution down, Review the breakdown, Waiting for Tasks, Acceptance by a person, Completed. While it waits, each approved Task runs the standard Task workflow, Implement then Review. In the Task workflow, Review can request changes, or report that the Specification needs a change: the Task goes back to Implement on hold, and the Specification goes back to Break the solution down, where the owner resumes or cancels the held Task. Teams can change all of this in their workflow definitions.',
      svg: svg.join(''),
      html: html.join(''),
      background,
    }),
  };
}
