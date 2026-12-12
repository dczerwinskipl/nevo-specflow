// A short example deck for engineering teams, 1920 × 1080: a cover, a statement with its
// argument, how a workflow file works, a cropped product screen, and what changes for the team.
// The diagram slide is made separately and slots in after the workflow slide.
//
// Every slide is a function (kit, screens) => { width, height, html }. `screens` comes from
// readScreens() in common.mjs; only the screen slide needs it.
import { at, crop, frame, gradient, h, mono, paletteOf, plane, slant } from './common.mjs';

const W = 1920;
const H = 1080;
const M = 120;

const display = (c, colour = c.ink) =>
  `font-size:64px;line-height:72px;font-weight:700;letter-spacing:-.02em;color:${colour}`;

/**
 * Cover, Night. One slanted edge runs the full height on the right; above a level seam the plane
 * is the brand gradient, below it Deep Blue. The title takes the open dark field.
 */
export function deckCover(kit) {
  const c = paletteOf(kit);
  const foot = 1180; // where the slanted edge meets the bottom
  const seam = 410;
  const edgeAt = (y) => foot + slant(H - y);

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.night, colour: c.snow },
      `${plane(
        [
          [edgeAt(0), 0],
          [W + 2, 0],
          [W + 2, seam],
          [edgeAt(seam), seam],
        ],
        gradient(c, 160, [10, 80, 135]),
      )}
${plane(
  [
    [edgeAt(seam), seam],
    [W + 2, seam],
    [W + 2, H + 2],
    [edgeAt(H + 2), H + 2],
  ],
  c.deep,
)}
${kit.logo('horizontal-colour-on-dark', { height: 60, style: `position:absolute;left:${M}px;top:${M - 8}px` })}
${at(
  `left:${M - 7}px;top:356px;width:1180px;font-size:112px;line-height:116px;font-weight:700;letter-spacing:-.04em;color:${c.snow}`,
  'Running coding agents through your team’s workflow',
  'h1',
)}
${at(`left:${M}px;bottom:${M - 12}px;font-size:32px;line-height:44px;font-weight:500;color:${c.fog}`, 'An introduction for engineering teams', 'p')}
${at(`right:${M}px;bottom:${M - 12}px;font-size:32px;line-height:44px;font-weight:500;color:${c.snow}`, '2026', 'p')}`,
    ),
  };
}

/**
 * Statement with its argument. Nevo Blue takes the left on a slanted edge and holds the question
 * at Statement size with the problem under it; the answer sits on Paper, low on the right, where
 * the edge leaves the most room.
 */
export function deckQuestion(kit) {
  const c = paletteOf(kit);
  const foot = 860;
  const edgeAt = (y) => foot + slant(H - y);
  const textLeft = 1120;
  const para = (text, colour, weight = 400) =>
    `<p style="margin:0 0 32px;font-size:34px;line-height:48px;font-weight:${weight};letter-spacing:-.005em;color:${colour}">${h(text)}</p>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [-2, -2],
          [edgeAt(-2), -2],
          [edgeAt(H + 2), H + 2],
          [-2, H + 2],
        ],
        c.blue,
      )}
${at(
  `left:${M - 8}px;top:${M + 10}px;width:1060px;font-size:144px;line-height:148px;font-weight:700;letter-spacing:-.045em;color:${c.paper}`,
  'Where is this work now?',
  'h1',
)}
${at(
  `left:${M}px;top:520px;width:720px`,
  para(
    'A coding agent can finish a step in one session. Review, fixes and acceptance come later, in other sessions and often from other people.',
    c.paper,
  ) +
    para(
      'Without a recorded state, someone has to rebuild it from chat history, branch names and memory.',
      c.paper,
    ),
)}
${at(
  `left:${textLeft}px;bottom:${M}px;width:${W - M - textLeft}px;font-size:44px;line-height:58px;font-weight:600;letter-spacing:-.015em;color:${c.ink}`,
  h(
    'Nevo SpecFlow records the step each Specification and Task is on, the result of each step, and the feedback that goes with it.',
  ),
  'p',
)}`,
    ),
  };
}

/**
 * How it works: a real excerpt of the standard Task workflow on a Night plane, with three
 * numbered notes on Snow that explain the lines they point to.
 */
export function deckWorkflowFile(kit) {
  const c = paletteOf(kit);
  const foot = 960;
  const edgeAt = (y) => foot + slant(H - y);
  const codeLeft = 1360;
  const codeTop = 290;
  const lh = 42;
  const k = (t) => `<span style="color:${c.fog}">${h(t)}</span>`;
  const v = (t) => `<span style="color:${c.snow}">${h(t)}</span>`;
  const hi = (t) => `<span style="color:${c.cyan}">${h(t)}</span>`;
  // Excerpt of .nevo/definitions/workflow/task-standard.yaml: the review step, with its title,
  // archetype, purpose and labels left out. Values are unchanged.
  const lines = [
    [`${k('- id: ')}${v('review')}`],
    [`${k('  executors: ')}${hi('[agent, human]')}`, 1],
    [k('  transitions:')],
    [`${k('    - id: ')}${v('approved')}`],
    [`${k('      to: ')}${v('{ terminal: completed }')}`],
    [`${k('    - id: ')}${hi('changes-requested')}`, 2],
    [`${k('      to: ')}${v('{ step: implement }')}`],
    [`${k('      feedback: ')}${hi('required')}`],
    [`${k('      continuation: ')}${v('auto')}`],
    [`${k('    - id: ')}${hi('escalated')}`, 3],
    [`${k('      to: ')}${v('{ step: implement }')}`],
    [`${k('      escalate: ')}${hi('true')}`],
  ];
  const marker = (n, colour, ground) =>
    `<span style="display:inline-flex;width:44px;height:44px;border-radius:22px;align-items:center;justify-content:center;font-size:24px;font-weight:700;color:${colour};background:${ground};font-variant-numeric:tabular-nums">${n}</span>`;
  const code = lines
    .map(
      ([text, n], i) =>
        `${at(`left:${codeLeft}px;top:${codeTop + i * lh}px;font-family:${mono};font-size:25px;line-height:${lh}px;white-space:pre`, text)}${
          n
            ? at(
                `left:${codeLeft - 64}px;top:${codeTop + i * lh - 1}px`,
                marker(n, c.night, c.cyan),
              )
            : ''
        }`,
    )
    .join('');
  const note = (n, text) =>
    `<div style="display:flex;gap:28px;margin-bottom:40px">${marker(n, c.paper, c.blue)}<p style="margin:0;width:700px;font-size:32px;line-height:46px;color:${c.ink}">${text}</p></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.snow, colour: c.ink },
      `${plane(
        [
          [edgeAt(-2), -2],
          [W + 2, -2],
          [W + 2, H + 2],
          [edgeAt(H + 2), H + 2],
        ],
        c.night,
      )}
${at(
  `left:${codeLeft}px;top:${codeTop - 112}px;font-family:${mono};font-size:22px;line-height:34px;color:${c.fog}`,
  `${h('.nevo/definitions/workflow/')}<br><span style="font-size:27px;color:${c.snow}">task-standard.yaml</span>`,
)}
${code}
${at(`left:${M - 4}px;top:${M}px;width:820px;${display(c)}`, 'The workflow is a file in your repository', 'h1')}
${at(
  `left:${M}px;top:400px`,
  note(1, 'Each step says who can run it: a coding agent, a person, or either.') +
    note(
      2,
      'When review asks for changes, feedback is required, and the Task goes back to Implement with it.',
    ) +
    note(
      3,
      'Review can escalate when the Specification itself has to change. The Task goes on hold, with the feedback, until the Specification is updated.',
    ),
)}`,
    ),
  };
}

/**
 * A product screen with one point: the Specifications list starts with the work that is waiting
 * for someone. The crop is the list's first group, enlarged; the Tasks column is left out.
 */
export function deckAttention(kit, screens) {
  const c = paletteOf(kit);
  const top = 392;
  const left = 40;
  const shot = { x: 285, y: 150, w: 822, h: 325 };
  const scale = 1.8;
  const shotLeft = 324;
  const shotTop = 458;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [left + slant(H - top), top],
          [W + 2, top],
          [W + 2, H + 2],
          [left - slant(2), H + 2],
        ],
        c.night,
      )}
${at(`left:${M - 4}px;top:${M - 8}px;width:1500px;${display(c)}`, 'Work that is waiting for someone comes first', 'h1')}
${at(
  `left:${M}px;top:${M + 92}px;width:1400px;font-size:34px;line-height:48px;color:${c.slate}`,
  'The Specifications list opens with Requires attention. Each row names the step to start and how far the workflow has got.',
  'p',
)}
${crop(screens.list, shot, scale, { left: shotLeft, top: shotTop, radius: 14, fade: 90, fadeTo: c.night })}`,
    ),
  };
}

/** What changes for the team: four concrete consequences, each traceable to the product. */
export function deckTeam(kit) {
  const c = paletteOf(kit);
  const foot = 470;
  const listLeft = 900;
  const items = [
    [
      'Review feedback reaches the next attempt',
      'A review that asks for changes must include feedback. The Task goes back to implementation with it.',
    ],
    [
      'Agents start from the recorded step',
      'Run with agent opens a managed session and gives the agent the brief for the step the Task is on.',
    ],
    [
      'Each kind of work can have its own workflow',
      'A Task type selects the workflow. UI implementation Tasks, for example, use the UI Task workflow.',
    ],
    [
      'Acceptance stays with a person',
      'In the standard Specification workflow, only a person can accept the delivered work.',
    ],
  ];
  const row = ([title, body], i) =>
    `<div style="display:flex;gap:36px;padding:30px 0 32px;border-top:2px solid ${i === 0 ? c.ink : c.line}">
<span style="flex:none;width:56px;font-size:34px;line-height:46px;font-weight:700;color:${c.blue};font-variant-numeric:tabular-nums">0${i + 1}</span>
<div><p style="margin:0 0 6px;font-size:36px;line-height:46px;font-weight:700;letter-spacing:-.01em;color:${c.ink}">${h(title)}</p>
<p style="margin:0;font-size:30px;line-height:42px;color:${c.slate}">${h(body)}</p></div></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [-2, -2],
          [foot + slant(H + 2), -2],
          [foot - slant(2), H + 2],
          [-2, H + 2],
        ],
        c.mist,
      )}
${at(`left:${M - 4}px;top:${M}px;width:640px;${display(c)}`, 'What changes for the team', 'h1')}
${kit.logo('horizontal-colour-on-light-accessible', { height: 52, style: `position:absolute;left:${M}px;bottom:${M}px` })}
${at(`left:${listLeft}px;top:${M}px;width:${W - M - listLeft}px`, items.map(row).join(''))}`,
    ),
  };
}

/** The deck in order; the diagram slide is inserted by the book after the workflow slide. */
export function deck(kit, screens) {
  return [
    { name: 'slide-1-cover', ...deckCover(kit) },
    { name: 'slide-2-question', ...deckQuestion(kit) },
    { name: 'slide-3-workflow-file', ...deckWorkflowFile(kit) },
    { name: 'slide-4-attention', ...deckAttention(kit, screens) },
    { name: 'slide-5-team', ...deckTeam(kit) },
  ];
}
