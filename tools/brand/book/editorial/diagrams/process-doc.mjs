// Documentation diagram, framed as an example: SpecFlow runs whatever workflows a repository
// defines, and this draws the two it installs as starting points, the standard Specification
// workflow with the standard Task workflow that
// runs inside its waiting step. Read from .nevo/definitions/workflow/specification-standard.yaml
// and task-standard.yaml; the notes on owner starts, holds and returns come from
// docs/architecture/workflow (workflow-tasks.md, workflow-runs-and-handoffs.md).
//
// Encoding, each fact once:
// - the main path is the only Nevo Blue line;
// - a path back is a dashed line, and its label says what it carries;
// - who does a step is a bracket above the steps, not a badge in every box;
// - the waiting step, where no one works, is a dashed box; end states are outlined pills.
import { block, diagramTheme, elbow, fragment, markers, PAD, stroke, text } from './theme.mjs';

export const processDocumentationSize = { width: 1344, height: 740 };

const STEP = { w: 156, h: 156, gap: 20, y: 92 };
const END = { x: 1232, w: 112 };
const stepX = (index) => index * (STEP.w + STEP.gap);
const stepBottom = STEP.y + STEP.h;
const mid = STEP.y + STEP.h / 2;

const specSteps = [
  { title: 'Gather requirements', result: 'Requirements agreed' },
  { title: 'Write the Specification', result: 'Specification written' },
  { title: 'Design the solution', result: 'Solution designed' },
  { title: 'Break the solution down', result: 'Breakdown proposed' },
  { title: 'Review the breakdown', result: 'Breakdown approved', note: 'Drafts become ready' },
  { title: 'Waiting for Tasks', result: 'All Tasks finished', wait: true },
  { title: 'Acceptance', result: 'Specification accepted', focus: true },
];

const TASK = { y: 452, h: 100, implementX: 704, reviewX: 984, w: 200 };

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
  const sectionLabel = (x, y, width, name, detail) =>
    html.push(
      block(
        x,
        y,
        width,
        `<span style="font-size:13px;line-height:18px;font-weight:600;letter-spacing:.06em;text-transform:uppercase">${text(name)}</span><span style="${small};margin-left:12px">${detail}</span>`,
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
        y - 28,
        x1 - x0,
        `<span style="font-size:14px;line-height:20px;font-weight:600">${text(title)}</span>${detail ? `<span style="${small};margin-left:8px">${text(detail)}</span>` : ''}`,
      ),
    );
  };

  const mainArrow = (x0, x1, y) =>
    svg.push(stroke(t, `M${x0},${y} L${x1 - 2},${y}`, { colour: t.main, width: 3, head: 'main' }));
  const backStyle = { colour: t.muted, width: 1.5, dash: '6 5', head: 'back' };

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, edge: t.edge })}</defs>`);

  // Specification: who does which step, then the steps on one row, left to right.
  sectionLabel(0, 0, 640, 'Specification', 'specification-standard.yaml');
  html.push(
    block(
      stepX(4),
      0,
      W - stepX(4),
      'Steps, who may do them, results, transitions and returns all come from the workflow definitions in <span style="color:' +
        t.text +
        ';font-weight:500">.nevo/definitions/workflow/</span>. Each team can change these or write its own.',
      small,
    ),
  );
  bracket(stepX(0), stepX(4) + STEP.w, 66, 'Agent or person', 'either one may do these steps here');
  bracket(stepX(5), stepX(5) + STEP.w, 66, 'Engine');
  bracket(stepX(6), stepX(6) + STEP.w, 66, 'Person only');

  specSteps.forEach((step, index) => {
    const x = stepX(index);
    // The owner's acceptance is the one step with a full-weight outline.
    const fill = step.wait ? t.quiet : t.surface;
    const ink = t.text;
    const sub = t.muted;
    svg.push(
      `<rect x="${x + 0.75}" y="${STEP.y + 0.75}" width="${STEP.w - 1.5}" height="${STEP.h - 1.5}" rx="10" fill="${fill}" stroke="${step.focus ? t.edge : t.strong}" stroke-width="${step.focus ? 2 : 1.25}"${step.wait ? ' stroke-dasharray="5 4"' : ''}/>`,
    );
    html.push(
      block(
        x + 14,
        STEP.y + 14,
        STEP.w - 26,
        `<p style="margin:0;${small};color:${sub};font-variant-numeric:tabular-nums">${String(index + 1).padStart(2, '0')}</p>
<p style="margin:6px 0 0;font-size:18px;line-height:23px;font-weight:600;letter-spacing:-.01em;color:${ink}">${text(step.title)}</p>`,
      ),
    );
    html.push(
      block(
        x + 14,
        STEP.y + 96,
        STEP.w - 22,
        `<p style="margin:0;${small};color:${ink}">${text(step.result)}</p>${step.note ? `<p style="margin:0;${small}">${text(step.note)}</p>` : ''}`,
        'height:44px;display:flex;flex-direction:column;justify-content:flex-end',
      ),
    );
    mainArrow(x + STEP.w, index < specSteps.length - 1 ? stepX(index + 1) : END.x, mid);
  });

  // End states: outlined, never filled, so they do not compete with the main path.
  const endState = (x, cy, width) => {
    svg.push(
      `<rect x="${x + 1}" y="${cy - 27}" width="${width - 2}" height="54" rx="27" fill="none" stroke="${t.edge}" stroke-width="2"/>`,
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

  endState(END.x, mid, END.w);

  // Step 4 receives three paths back, each on its own point of the bottom edge.
  const into4 = { owner: stepX(3) + 24, escalation: stepX(3) + 72, review: stepX(3) + 124 };

  // Review the breakdown → Break the solution down, with feedback.
  const reviewLoopY = stepBottom + 32;
  svg.push(
    stroke(
      t,
      elbow([
        [stepX(4) + 40, stepBottom],
        [stepX(4) + 40, reviewLoopY],
        [into4.review, reviewLoopY],
        [into4.review, stepBottom + 3],
      ]),
      backStyle,
    ),
  );
  label(stepX(4) + 52, stepBottom + 8, 150, `${strong('Changes requested')}<br>Feedback required`);

  // Owner returns (`returns` in the definition): back to steps 1 to 4, once reached.
  const busY = stepBottom + 76;
  const ticks = [stepX(0) + 78, stepX(1) + 78, stepX(2) + 78, into4.owner];
  svg.push(
    stroke(t, `M${ticks[0]},${busY} L${ticks[3]},${busY}`, {
      colour: t.muted,
      width: 1.5,
      dash: '6 5',
    }),
  );
  for (const x of ticks) {
    svg.push(stroke(t, `M${x},${busY} L${x},${stepBottom + 3}`, backStyle));
  }

  label(
    0,
    busY + 14,
    into4.owner + 8,
    `${strong('Owner returns in this definition.')} The owner can move the Specification back to any of these steps it has already reached, with feedback, until it is completed.`,
  );

  // The Task workflow, run by the waiting step once for every approved Task.
  const dropX = stepX(5) + 64;
  const taskBracketY = TASK.y - 20;
  svg.push(
    stroke(t, `M${dropX},${stepBottom} L${dropX},${taskBracketY}`, { colour: t.edge, width: 1.5 }),
  );
  svg.push(`<circle cx="${dropX}" cy="${taskBracketY}" r="3.5" fill="${t.edge}"/>`);
  html.push(
    block(
      dropX + 16,
      taskBracketY - 88,
      W - dropX - 16,
      `<p style="margin:0;font-size:13px;line-height:18px;font-weight:600;letter-spacing:.06em;text-transform:uppercase">Task</p>
<p style="margin:2px 0 0;${small}">task-standard.yaml. Each approved Task runs the workflow its Task type names, here the standard Task workflow. The owner starts each Task.</p>`,
    ),
  );
  bracket(TASK.implementX, TASK.reviewX + TASK.w, taskBracketY, 'Agent or person');

  const taskBox = (x, title, result) => {
    svg.push(
      `<rect x="${x + 0.75}" y="${TASK.y + 0.75}" width="${TASK.w - 1.5}" height="${TASK.h - 1.5}" rx="10" fill="${t.surface}" stroke="${t.strong}" stroke-width="1.25"/>`,
    );
    html.push(
      block(
        x + 16,
        TASK.y + 16,
        TASK.w - 28,
        text(title),
        'font-size:18px;line-height:23px;font-weight:600;letter-spacing:-.01em',
      ),
    );
    html.push(
      block(x + 16, TASK.y + TASK.h - 32, TASK.w - 24, text(result), `${small};color:${t.text}`),
    );
  };

  taskBox(TASK.implementX, 'Implement', 'Implemented');
  taskBox(TASK.reviewX, 'Review', 'Approved');
  const taskMid = TASK.y + TASK.h / 2;
  mainArrow(TASK.implementX + TASK.w, TASK.reviewX, taskMid);
  mainArrow(TASK.reviewX + TASK.w, END.x, taskMid);
  endState(END.x, taskMid, END.w);

  // Task side: Review → Implement with feedback (inner loop), and the escalation that also goes
  // back to Implement with feedback while the Task is put on hold (outer loop, nested so the two
  // never cross).
  const taskBottom = TASK.y + TASK.h;
  const loopY = taskBottom + 28;
  svg.push(
    stroke(
      t,
      elbow([
        [TASK.reviewX + 48, taskBottom],
        [TASK.reviewX + 48, loopY],
        [TASK.implementX + 152, loopY],
        [TASK.implementX + 152, taskBottom + 3],
      ]),
      backStyle,
    ),
  );
  label(
    TASK.implementX + 152,
    loopY + 8,
    TASK.reviewX + 48 - TASK.implementX - 152,
    `${strong('Changes requested')}<br>Feedback required`,
    'text-align:center',
  );

  const holdY = loopY + 64;
  svg.push(
    stroke(
      t,
      elbow([
        [TASK.reviewX + 150, taskBottom],
        [TASK.reviewX + 150, holdY],
        [TASK.implementX + 40, holdY],
        [TASK.implementX + 40, taskBottom + 3],
      ]),
      { ...backStyle, colour: t.edge, head: 'edge' },
    ),
  );
  label(
    TASK.implementX,
    holdY + 8,
    TASK.reviewX + 150 - TASK.implementX,
    `${strong('The Specification needs a change')}<br>Back to Implement with feedback. The Task is put on hold.`,
  );

  // Specification side: the waiting step goes back to Break the solution down. The owner starts
  // that step, and there resumes or cancels the held Task.
  const escY = stepBottom + 60;
  const escFrom = stepX(5) + 20;
  svg.push(
    stroke(
      t,
      elbow([
        [escFrom, stepBottom],
        [escFrom, escY],
        [into4.escalation, escY],
        [into4.escalation, stepBottom + 3],
      ]),
      { ...backStyle, colour: t.edge, head: 'edge' },
    ),
  );
  label(
    into4.escalation + 14,
    escY + 8,
    escFrom - into4.escalation - 24,
    `${strong('A Task needs a Specification change')}<br>Owner action. The Specification goes back to the breakdown, where the held Task is resumed or cancelled.`,
  );

  // Key: only what the drawing cannot say by itself.
  const keyY = H - 22;
  const key = (x, sample, value) => {
    svg.push(sample(x, keyY));
    label(x + 48, keyY - 10, 280, value, `font-size:14px;line-height:20px;color:${t.text}`);
  };

  key(
    0,
    (x, y) => stroke(t, `M${x},${y} L${x + 36},${y}`, { colour: t.main, width: 2.5, head: 'main' }),
    'Main path',
  );
  key(150, (x, y) => stroke(t, `M${x},${y} L${x + 36},${y}`, backStyle), 'Returns (with feedback)');
  key(
    360,
    (x, y) =>
      `<rect x="${x + 0.75}" y="${y - 9}" width="34" height="18" rx="4" fill="${t.quiet}" stroke="${t.strong}" stroke-width="1.5" stroke-dasharray="4 3"/>`,
    'No one works here; the Engine waits',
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
