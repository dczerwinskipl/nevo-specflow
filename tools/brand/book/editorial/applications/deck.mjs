// A product presentation, 1920 × 1080: three alternative covers and six slides, one point each.
// The slides vary their composition on purpose: a typographic contrast, a comparison, a product
// screen, a diagram, a code excerpt and a closing slide. Only some use the slanted edge.
//
// Product claims come from README.md and the installed Task workflow
// (.nevo/definitions/workflow/task-standard.yaml); the source is noted on each slide.
//
// Every slide is a function (kit, screens) => { width, height, html }. `screens` holds the
// screenshots read by readScreen() in common.mjs, 1440 × 900 CSS px from the demo app; the deck
// uses `overviewLight` (/specs/packaging, light theme).
import { at, crop, frame, gradient, h, mono, paletteOf, plane, slant } from './common.mjs';

const W = 1920;
const H = 1080;
const M = 120;

const type = (size, line, weight, colour, extra = '') =>
  `font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${colour};${extra}`;
const display = (size, colour) =>
  type(size, Math.round(size * 1.04), 700, colour, 'letter-spacing:-.035em');
const headline = (colour) => type(64, 72, 700, colour, 'letter-spacing:-.025em');

/** A plane right of a slanted edge whose foot (at the bottom of the slide) is at x = foot. */
const rightOf = (foot, fill) =>
  plane(
    [
      [foot + slant(H + 2), -2],
      [W + 2, -2],
      [W + 2, H + 2],
      [foot - slant(2), H + 2],
    ],
    fill,
  );

const slide = (ground, colour, body) => ({
  width: W,
  height: H,
  html: frame({ width: W, height: H, ground, colour }, body),
});

/**
 * Cover A, product first. Night; the horizontal lockup set large carries the product name, the
 * positioning line sits under it. Deep Blue and a gradient plane close the right edge.
 */
export function coverProduct(kit) {
  const c = paletteOf(kit);

  return slide(
    c.night,
    c.snow,
    `${rightOf(1210, c.deep)}
${rightOf(1640, gradient(c, 20, [0, 60, 120]))}
${at(`left:${M}px;top:${M}px;${type(28, 36, 500, c.azure, 'letter-spacing:.02em')}`, 'Product overview', 'p')}
${kit.logo('horizontal-colour-on-dark', { height: 196, style: `position:absolute;left:${M - 6}px;top:340px` })}
${at(`left:${M}px;top:640px;width:900px;${type(56, 70, 500, c.snow, 'letter-spacing:-.015em')}`, 'Spec-driven development<br>with configurable workflows.', 'p')}
${at(`left:${M}px;bottom:${M - 12}px;${type(26, 34, 400, c.fog)}`, 'December 2026', 'p')}`,
  );
}

/**
 * Cover B, value first. Paper; the accessible lockup at a size that still names the product,
 * the value line set large, Mist and a gradient plane on the right.
 */
export function coverValue(kit) {
  const c = paletteOf(kit);

  return slide(
    c.paper,
    c.ink,
    `${rightOf(1180, c.mist)}
${rightOf(1600, gradient(c, 20, [0, 60, 120]))}
${kit.logo('horizontal-colour-on-light-accessible', { height: 92, style: `position:absolute;left:${M - 3}px;top:${M}px` })}
${at(`left:${M - 5}px;top:390px;width:1240px;${display(112, c.ink)}`, 'From specification<br>to implementation.', 'h1')}
${at(`left:${M}px;top:672px;width:820px;${type(40, 54, 400, c.slate)}`, 'Configurable development workflows for engineering teams and coding agents.', 'p')}
${at(`left:${M}px;bottom:${M - 12}px;${type(26, 34, 400, c.slate)}`, 'Product introduction', 'p')}`,
  );
}

/**
 * Cover C, product showcase. Night; lockup and positioning on the left, the real Specification
 * Overview (light theme) on Deep Blue and Nevo Blue planes, running off the right and bottom edges.
 */
export function coverShowcase(kit, screens) {
  const c = paletteOf(kit);
  const scale = 1.18;
  const left = 1000;
  const top = 250;
  const region = { x: 266, y: 88, w: (W - left) / scale, h: (H - top) / scale };

  return slide(
    c.night,
    c.snow,
    `${rightOf(800, c.deep)}
${rightOf(1500, c.blue)}
${kit.logo('horizontal-colour-on-dark', { height: 80, style: `position:absolute;left:${M - 3}px;top:${M}px` })}
${at(`left:${M - 4}px;top:380px;width:820px;${display(80, c.snow)}`, 'Spec-driven<br>development with<br>configurable<br>workflows.', 'h1')}
${at(`left:${M}px;bottom:${M - 12}px;${type(26, 34, 400, c.fog)}`, 'Product overview · 2026', 'p')}
${crop(screens.overviewLight, region, scale, { left, top, radius: 14, shadow: '0 30px 80px rgba(1,19,34,.45)' })}`,
  );
}

/**
 * Problem and solution, typographic. One question, two answers in a horizontal split: the usual
 * answer on Paper, the product's answer on Night. Source: README, first paragraph.
 */
export function slideWhere(kit) {
  const c = paletteOf(kit);
  const seam = 600;
  const label = (text, colour) =>
    `<p style="margin:0 0 18px;${type(30, 38, 600, colour)}">${h(text)}</p>`;

  return slide(
    c.paper,
    c.ink,
    `${plane(
      [
        [-2, seam],
        [W + 2, seam],
        [W + 2, H + 2],
        [-2, H + 2],
      ],
      c.night,
    )}
${at(`left:${M}px;top:${M}px;width:1400px;${headline(c.ink)}`, 'Where the development process is kept', 'h1')}
${at(
  `left:${M}px;top:290px;width:1500px`,
  `${label('Coding agent in a chat', c.slate)}<p style="margin:0 0 20px;${display(104, c.slate)}">Chat history</p>`,
)}
${at(
  `left:${M}px;top:${seam + 110}px;width:1600px`,
  `${label('Nevo SpecFlow', c.azure)}<p style="margin:0 0 30px;${display(104, c.snow)}">Git repository</p><p style="margin:0;max-width:1240px;${type(34, 46, 400, c.fog)}">Workflow definitions are versioned with the code. Task state persists across agent sessions.</p>`,
)}`,
  );
}

/**
 * Visual comparison: one question, three short answers in columns. Nevo SpecFlow takes the last
 * column on a full-height Nevo Blue plane.
 */
export function slideCompare(kit) {
  const c = paletteOf(kit);
  const top = 440;
  const blue = 1220;
  const column = (x, width, name, answer, text, colours) =>
    at(
      `left:${x}px;top:${top}px;width:${width}px`,
      `<p style="margin:0 0 26px;${type(30, 38, 600, colours[0])}">${h(name)}</p><p style="margin:0 0 30px;${display(68, colours[1])}">${h(answer)}</p><p style="margin:0;${type(32, 44, 400, colours[2])}">${h(text)}</p>`,
    );

  return slide(
    c.paper,
    c.ink,
    `${plane(
      [
        [blue, -2],
        [W + 2, -2],
        [W + 2, H + 2],
        [blue, H + 2],
      ],
      c.blue,
    )}
${at(`left:${M}px;top:${M}px;width:1060px;${headline(c.ink)}`, 'Choosing the next step', 'h1')}
${at(`left:${M}px;top:${top - 48}px;width:${blue - 2 * M}px;border-top:2px solid ${c.line}`, '')}
${column(M, 440, 'Coding agent in a chat', 'The agent', 'The agent or the person in the chat decides what happens next.', [c.slate, c.ink, c.slate])}
${column(640, 440, 'Ticket tracker', 'A person', 'Tickets are moved by hand. The tracker does not run the work.', [c.slate, c.ink, c.slate])}
${column(blue + 80, W - blue - 80 - 70, 'Nevo SpecFlow', 'The workflow', 'A step result selects a transition. The Engine applies and records it.', [c.snow, c.paper, c.paper])}`,
  );
}

/**
 * Product feature: the real Specification Overview, light theme, enlarged 1.7× so the interface
 * text reads on a projector. Three notes on the left point at what the speaker talks about.
 */
export function slideOverview(kit, screens) {
  const c = paletteOf(kit);
  const scale = 1.7;
  const left = 470;
  const top = 300;
  const region = { x: 270, y: 190, w: 795, h: 400 };
  const yOf = (cssY) => top + (cssY - region.y) * scale;
  const shotEdge = left + (286 - region.x) * scale;
  const note = (cssY, text) =>
    `${at(`left:${M}px;top:${yOf(cssY) - 40}px;width:290px;${type(30, 40, 500, c.ink)}`, text, 'p')}${at(`left:430px;top:${yOf(cssY) - 1}px;width:${shotEdge - 438}px;height:2px;background:${c.blue}`, '')}`;

  return slide(
    c.paper,
    c.ink,
    `${rightOf(760, c.deep)}
${at(`left:${M}px;top:${M}px;width:1000px;${headline(c.ink)}`, 'Specification overview', 'h1')}
${crop(screens.overviewLight, region, scale, { left, top, radius: 12, shadow: '0 24px 70px rgba(1,19,34,.28)' })}
${note(256, 'Progress through the workflow')}
${note(387, 'Start the next Task with an agent')}
${note(529, 'Every result is recorded')}`,
  );
}

/**
 * Conceptual diagram: what the standard Task workflow does when review asks for changes. Three
 * steps in a row and one return path. Source: task-standard.yaml (escalation left out).
 */
export function slideReturn(kit) {
  const c = paletteOf(kit);
  const top = 420;
  const nodeH = 176;
  const nodeW = 420;
  const gap = 640;
  const nodes = [
    [M, 'Implement', 'Agent or person', c.night, c.snow, c.fog],
    [M + gap, 'Review', 'Agent or person', c.night, c.snow, c.fog],
    [M + 2 * gap, 'Completed', 'The Task is done', c.blue, c.paper, c.paper],
  ];
  const node = ([x, name, who, fill, colour, sub]) =>
    at(
      `left:${x}px;top:${top}px;width:${nodeW}px;height:${nodeH}px;box-sizing:border-box;padding:40px 44px;background:${fill};border-radius:10px`,
      `<p style="margin:0 0 8px;${type(52, 56, 700, colour, 'letter-spacing:-.02em')}">${h(name)}</p><p style="margin:0;${type(28, 36, 400, sub)}">${h(who)}</p>`,
    );
  const mid = top + nodeH / 2;
  const arrow = (x1, x2, label) =>
    `<line x1="${x1}" y1="${mid}" x2="${x2 - 14}" y2="${mid}" stroke="${c.ink}" stroke-width="4"/><path d="M${x2 - 18} ${mid - 13} L${x2} ${mid} L${x2 - 18} ${mid + 13} Z" fill="${c.ink}"/>` +
    `<text x="${(x1 + x2) / 2}" y="${mid - 22}" text-anchor="middle" font-size="26" fill="${c.slate}">${h(label)}</text>`;
  const a = M + nodeW / 2;
  const b = M + gap + nodeW / 2;
  const low = top + nodeH + 150;
  const back = `<path d="M${b} ${top + nodeH} V${low - 40} Q${b} ${low} ${b - 40} ${low} H${a + 40} Q${a} ${low} ${a} ${low - 40} V${top + nodeH + 18}" fill="none" stroke="${c.blue}" stroke-width="5"/><path d="M${a - 14} ${top + nodeH + 22} L${a} ${top + nodeH} L${a + 14} ${top + nodeH + 22} Z" fill="${c.blue}"/>`;

  return slide(
    c.snow,
    c.ink,
    `${at(`left:${M}px;top:${M}px;width:1300px;${headline(c.ink)}`, 'Changes requested in review', 'h1')}
<svg style="position:absolute;left:0;top:0" width="${W}" height="${H}" font-family="Inter,sans-serif">${arrow(M + nodeW, M + gap, 'Implemented')}${arrow(M + gap + nodeW, M + 2 * gap, 'Approved')}${back}</svg>
${nodes.map(node).join('')}
${at(`left:${a + 50}px;top:${low - 70}px;width:${b - a - 100}px;text-align:center;${type(34, 44, 600, c.blue)}`, 'Changes requested', 'p')}
${at(`left:${b + 70}px;top:${low - 92}px;width:${W - b - 70 - M}px;${type(30, 42, 400, c.ink)}`, 'Feedback is required and returns with the Task. The next attempt can start automatically.', 'p')}
${at(`left:${M}px;bottom:${M - 20}px;width:1400px;${type(26, 34, 400, c.slate)}`, 'Simplified from the installed Task workflow example. Steps and rules are configurable.', 'p')}`,
  );
}

/**
 * Technical: the review step of the installed Task workflow, set large on Night, with four notes
 * on the lines that matter. Source: task-standard.yaml, lines 22–41, escalation left out.
 */
export function slideYaml(kit) {
  const c = paletteOf(kit);
  const top = 330;
  const lh = 58;
  const k = (t) => `<span style="color:${c.fog}">${h(t)}</span>`;
  const v = (t) => `<span style="color:${c.snow}">${h(t)}</span>`;
  const hi = (t) => `<span style="color:${c.cyan}">${h(t)}</span>`;
  const lines = [
    [`${k('- id: ')}${v('review')}`],
    [`${k('  executors: ')}${hi('[agent, human]')}`, 'Run by an agent or a person'],
    [`${k('  archetype: ')}${hi('reviewer')}`, 'Agent profile, provider and model'],
    [k('  transitions:')],
    [`${k('    - id: ')}${v('approved')}`],
    [`${k('      to: ')}${v('{ terminal: completed }')}`],
    [`${k('    - id: ')}${v('changes-requested')}`],
    [`${k('      to: ')}${hi('{ step: implement }')}`, 'Returns the Task to Implement'],
    [`${k('      feedback: ')}${v('required')}`],
    [`${k('      continuation: ')}${hi('auto')}`, 'Next attempt starts automatically'],
  ];
  const leaderFrom = 900;
  const noteX = 1120;
  const code = lines
    .map(([text, note], i) => {
      const y = top + i * lh;
      const line = at(
        `left:${M}px;top:${y}px;font-family:${mono};font-size:38px;line-height:${lh}px;white-space:pre`,
        text,
      );

      return note
        ? `${line}${at(`left:${leaderFrom}px;top:${y + lh / 2}px;width:${noteX - leaderFrom - 30}px;height:2px;background:rgba(255,255,255,.22)`, '')}${at(`left:${noteX}px;top:${y + 7}px;width:${W - noteX - M + 40}px;${type(32, 44, 500, c.snow)}`, note, 'p')}`
        : line;
    })
    .join('');

  return slide(
    c.night,
    c.snow,
    `${at(`left:${M}px;top:${M}px;width:1500px;${headline(c.snow)}`, 'Workflow configuration', 'h1')}
${at(`left:${M}px;top:${M + 96}px;font-family:${mono};${type(26, 34, 400, c.fog)}`, h('.nevo/definitions/workflow/task-standard.yaml · review step'), 'p')}
${code}`,
  );
}

/**
 * Closing: how to try it. Paper; a gradient plane on the left edge, the commands set large, the
 * accessible lockup at the foot. Source: README, Getting started.
 */
export function slideStart(kit) {
  const c = paletteOf(kit);
  const x = 720;

  return slide(
    c.paper,
    c.ink,
    `${plane(
      [
        [-2, -2],
        [170 + slant(H + 2), -2],
        [170 - slant(2), H + 2],
        [-2, H + 2],
      ],
      gradient(c, 160, [0, 70, 130]),
    )}
${at(`left:${x - 4}px;top:${M + 40}px;width:1100px;${display(88, c.ink)}`, 'Getting started', 'h1')}
${at(`left:${x}px;top:460px;font-family:${mono};${type(48, 72, 500, c.ink)}`, 'nevo-specflow init<br>nevo-specflow start', 'p')}
${at(`left:${x}px;top:660px;width:1080px;${type(30, 42, 400, c.slate)}`, 'No public builds yet. See the README to install from source.', 'p')}
${kit.logo('horizontal-colour-on-light-accessible', { height: 64, style: `position:absolute;left:${x - 2}px;bottom:${M}px` })}
${at(`left:${x + 380}px;bottom:${M + 14}px;${type(28, 36, 400, c.slate)}`, 'github.com/dczerwinskipl/nevo-specflow', 'p')}`,
  );
}

/** The deck in order: covers A, B and C, then six slides. */
export function deck(kit, screens) {
  return [
    { name: 'cover-a-product', ...coverProduct(kit) },
    { name: 'cover-b-value', ...coverValue(kit) },
    { name: 'cover-c-showcase', ...coverShowcase(kit, screens) },
    { name: 'slide-01-where', ...slideWhere(kit) },
    { name: 'slide-02-compare', ...slideCompare(kit) },
    { name: 'slide-03-overview', ...slideOverview(kit, screens) },
    { name: 'slide-04-return', ...slideReturn(kit) },
    { name: 'slide-05-yaml', ...slideYaml(kit) },
    { name: 'slide-06-start', ...slideStart(kit) },
  ];
}
