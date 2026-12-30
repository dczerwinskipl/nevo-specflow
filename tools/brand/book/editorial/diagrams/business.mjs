// A business process with nothing to do with Nevo SpecFlow, invoice approval, drawn in the same
// visual language as the product diagrams: who does each step, one decision, one step where
// nobody works, returns with feedback, and two end states. It shows the language is general.
//
// Encoding: the forward path is Nevo Blue; a return is dashed and says what it carries; an early
// end is a thin solid line; the waiting step is a dashed box; end states are outlined pills.
import { block, diagramTheme, elbow, fragment, markers, PAD, stroke, text } from './theme.mjs';

const ROW = { y: 72, h: 120 };
const mid = ROW.y + ROW.h / 2;
const bottom = ROW.y + ROW.h;

const steps = [
  {
    x: 0,
    w: 168,
    role: 'Accounts payable',
    title: 'Receive the invoice',
    result: 'Invoice logged',
  },
  { x: 204, w: 168, role: 'Accounts payable', title: 'Match it to the order', result: 'Matched' },
  { x: 408, w: 168, role: 'Budget owner', title: 'Approve the spend', result: 'Approved' },
  { x: 800, w: 168, role: 'Finance director', title: 'Second approval', result: 'Approved' },
  {
    x: 1004,
    w: 156,
    role: 'Waiting',
    title: 'Next payment run',
    result: 'Paid on Fridays',
    wait: true,
  },
];
const DECISION = { cx: 680, w: 136, h: 96 };
const PAID = { x: 1184, w: 112 };
const REJECTED = { x: 380, y: 320, w: 120, h: 44 };

/**
 * Invoice approval, as a documentation diagram.
 * Options: `theme` 'light' | 'dark'; `background` paints the ground behind it.
 */
export function businessProcessExample(kit, { theme = 'light', background = false } = {}) {
  const t = diagramTheme(kit, theme);
  const W = 1296;
  const H = 432;
  const svg = [];
  const html = [];
  const small = `font-size:13px;line-height:18px;color:${t.muted}`;
  const strong = (value) => `<b style="font-weight:600;color:${t.text}">${text(value)}</b>`;
  const main = { colour: t.main, width: 3, head: 'main' };
  const back = { colour: t.muted, width: 1.5, dash: '6 5', head: 'back' };
  const end = { colour: t.strong, width: 1.5, head: 'end' };

  svg.push(`<defs>${markers(t, { main: t.main, back: t.muted, end: t.strong })}</defs>`);

  const label = (x, y, w, value, style = '') =>
    html.push(block(x, y, w, value, `${small};${style}`));
  const pill = (x, y, w, hgt, value) => {
    svg.push(
      `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${hgt - 2}" rx="${(hgt - 2) / 2}" fill="none" stroke="${t.edge}" stroke-width="2"/>`,
    );
    html.push(
      block(
        x,
        y,
        w,
        text(value),
        `height:${hgt}px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:600`,
      ),
    );
  };

  // Paths first, so the boxes sit on top of them.
  const arrow = (x0, x1) => svg.push(stroke(t, `M${x0},${mid} L${x1 - 2},${mid}`, main));
  const [receive, match, approve, second, wait] = steps;
  const left = DECISION.cx - DECISION.w / 2;
  const right = DECISION.cx + DECISION.w / 2;
  arrow(receive.x + receive.w, match.x);
  arrow(match.x + match.w, approve.x);
  arrow(approve.x + approve.w, left);
  arrow(right, second.x);
  arrow(second.x + second.w, wait.x);
  arrow(wait.x + wait.w, PAID.x);

  // Up to the limit, the invoice skips the second approval.
  const skipY = 32;
  const waitTop = wait.x + wait.w / 2;
  svg.push(
    stroke(
      t,
      elbow([
        [DECISION.cx, mid - DECISION.h / 2],
        [DECISION.cx, skipY],
        [waitTop, skipY],
        [waitTop, ROW.y - 2],
      ]),
      main,
    ),
  );
  label(DECISION.cx + 14, skipY - 26, 200, strong('No'), 'font-size:14px');
  label(right + 10, mid - 30, 40, strong('Yes'), 'font-size:14px');

  // Returns with feedback, each under its own pair of steps.
  const laneY = bottom + 32;
  svg.push(
    stroke(
      t,
      elbow([
        [match.x + 40, bottom],
        [match.x + 40, laneY],
        [receive.x + 120, laneY],
        [receive.x + 120, bottom + 3],
      ]),
      back,
    ),
  );
  label(
    receive.x + 40,
    laneY + 10,
    300,
    `${strong('Does not match')}<br>Ask the supplier for a corrected invoice`,
  );
  svg.push(
    stroke(
      t,
      elbow([
        [second.x + 40, bottom],
        [second.x + 40, laneY],
        [approve.x + 112, laneY],
        [approve.x + 112, bottom + 3],
      ]),
      back,
    ),
  );
  label(
    approve.x + 128,
    laneY + 10,
    300,
    `${strong('Questions')}<br>Back to the budget owner with feedback`,
  );

  // Either approver can end the process early.
  const rejectMid = REJECTED.y + REJECTED.h / 2;
  svg.push(stroke(t, `M${approve.x + 32},${bottom} L${approve.x + 32},${REJECTED.y - 2}`, end));
  svg.push(
    stroke(
      t,
      elbow([
        [second.x + 128, bottom],
        [second.x + 128, rejectMid],
        [REJECTED.x + REJECTED.w + 2, rejectMid],
      ]),
      end,
    ),
  );

  // Steps: who does it, the step, and the result that moves it on.
  steps.forEach((step) => {
    svg.push(
      `<rect x="${step.x + 0.75}" y="${ROW.y + 0.75}" width="${step.w - 1.5}" height="${ROW.h - 1.5}" rx="8" fill="${step.wait ? t.quiet : t.surface}" stroke="${t.strong}" stroke-width="1.25"${step.wait ? ' stroke-dasharray="5 4"' : ''}/>`,
    );
    html.push(
      block(
        step.x + 14,
        ROW.y + 12,
        step.w - 24,
        `<p style="margin:0;font-size:12px;line-height:16px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:${t.muted}">${text(step.role)}</p>
<p style="margin:4px 0 0;font-size:17px;line-height:22px;font-weight:600;letter-spacing:-.01em">${text(step.title)}</p>`,
      ),
    );
    label(step.x + 14, ROW.y + ROW.h - 30, step.w - 24, text(step.result), `color:${t.text}`);
  });

  // The decision.
  const top = mid - DECISION.h / 2;
  svg.push(
    `<path d="M${DECISION.cx},${top} L${right},${mid} L${DECISION.cx},${top + DECISION.h} L${left},${mid} Z" fill="${t.surface}" stroke="${t.strong}" stroke-width="1.25" stroke-linejoin="round"/>`,
  );
  html.push(
    block(
      left,
      mid - 20,
      DECISION.w,
      'Over<br>€10,000?',
      'text-align:center;font-size:15px;line-height:20px;font-weight:600',
    ),
  );

  pill(PAID.x, mid - 26, PAID.w, 52, 'Paid');
  pill(REJECTED.x, REJECTED.y, REJECTED.w, REJECTED.h, 'Rejected');

  // Key.
  const keyY = H - 10;
  const key = (x, sample, value) => {
    svg.push(sample(x, keyY));
    label(x + 46, keyY - 10, 280, text(value), `font-size:13px;line-height:20px;color:${t.text}`);
  };

  key(0, (x, y) => stroke(t, `M${x},${y} L${x + 34},${y}`, { ...main, width: 2.5 }), 'Main path');
  key(150, (x, y) => stroke(t, `M${x},${y} L${x + 34},${y}`, back), 'Returns (with feedback)');
  key(380, (x, y) => stroke(t, `M${x},${y} L${x + 34},${y}`, end), 'Ends early');
  key(
    520,
    (x, y) =>
      `<rect x="${x + 0.75}" y="${y - 8}" width="32" height="16" rx="4" fill="${t.quiet}" stroke="${t.strong}" stroke-width="1.25" stroke-dasharray="4 3"/>`,
    'Waiting, no active work',
  );

  return {
    width: W + 2 * PAD,
    height: H + 2 * PAD,
    title: 'Business process example: invoice approval',
    html: fragment(t, {
      width: W,
      height: H,
      label:
        'Invoice approval. Accounts payable receives the invoice and matches it to the order; an invoice that does not match goes back with a request to the supplier. The budget owner approves the spend. Invoices over 10,000 euros need a second approval by the finance director, who can send questions back to the budget owner. Either approver can reject the invoice. Approved invoices wait for the next payment run and are paid.',
      svg: svg.join(''),
      html: html.join(''),
      background,
    }),
  };
}
