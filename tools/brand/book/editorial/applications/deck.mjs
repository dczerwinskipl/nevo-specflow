// A ten-slide product presentation for engineering leads, 1920 × 1080. It says what Nevo SpecFlow
// does, shows real screens, and explains how it differs from chat-based coding agents and ticket
// trackers. Every product claim is taken from the README, the workflow definitions or the
// architecture documents; the source is noted next to each slide.
//
// Every slide is a function (kit, screens) => { width, height, html }. `screens` holds the
// screenshots read by readScreen() in common.mjs: `list`, `overview`, `task` (dark) and
// `listLight`, `overviewLight` (light), all 1440 × 900 CSS px from the demo app.
import { at, crop, frame, gradient, h, mono, paletteOf, plane, slant } from './common.mjs';

const W = 1920;
const H = 1080;
const M = 120;

/** Slide title: 72 px, set tight. */
const heading = (colour) =>
  `font-size:72px;line-height:80px;font-weight:700;letter-spacing:-.025em;color:${colour}`;
/** Body text: 34 px, so it reads when projected. */
const body = (colour) => `font-size:34px;line-height:48px;font-weight:400;color:${colour}`;
const para = (text, colour, gap = 28) =>
  `<p style="margin:0 0 ${gap}px;${body(colour)}">${h(text)}</p>`;
/** A plane between two parallel slanted edges whose feet sit at x = a and x = b. */
const band = (a, b, fill, top = -2, bottom = H + 2) =>
  plane(
    [
      [a + slant(H - top), top],
      [b + slant(H - top), top],
      [b + slant(H - bottom), bottom],
      [a + slant(H - bottom), bottom],
    ],
    fill,
  );
const edge = (foot) => (y) => foot + slant(H - y);

/**
 * 1. Cover. Paper ground; a Night plane holds the left third with the logo, and a fragment of the
 * brand gradient closes its foot. The title reads on Paper to the right.
 */
export function slideCover(kit) {
  const c = paletteOf(kit);
  const e = edge(560);
  const seam = 780;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [-2, -2],
          [e(-2), -2],
          [e(seam), seam],
          [-2, seam],
        ],
        c.night,
      )}
${plane(
  [
    [-2, seam],
    [e(seam), seam],
    [e(H + 2), H + 2],
    [-2, H + 2],
  ],
  gradient(c, 20, [0, 60, 120]),
)}
${kit.logo('horizontal-colour-on-dark', { height: 56, style: `position:absolute;left:${M}px;top:${M - 8}px` })}
${at(
  `left:1000px;top:200px;width:800px;font-size:100px;line-height:104px;font-weight:700;letter-spacing:-.04em;color:${c.ink}`,
  'Coding agents, run through the process your team defines',
  'h1',
)}
${at(
  `left:1004px;top:752px;width:760px;${body(c.slate)}`,
  'Nevo SpecFlow is a self-hosted workflow Engine. Steps, executors and review rules live in YAML files in your repository.',
  'p',
)}`,
    ),
  };
}

/**
 * 2. How it differs, by category: who decides the next step. Night on the left holds the
 * question; three rows on Paper answer it, the last one for Nevo SpecFlow.
 */
export function slideDifference(kit) {
  const c = paletteOf(kit);
  const e = edge(380);
  const left = 900;
  const rows = [
    [
      'Chat-based coding agents',
      'The agent, or the person in the chat, decides what happens next. Review results and feedback stay in the conversation.',
      c.slate,
    ],
    [
      'Ticket trackers',
      'People move a ticket by hand. The tracker records the status but does not run the work.',
      c.slate,
    ],
    [
      'Nevo SpecFlow',
      'A workflow definition in your repository decides. The Engine records each result with its feedback and starts the next step.',
      c.ink,
    ],
  ];
  const row = ([name, text, colour], i) =>
    `<div style="padding:30px 0 34px;border-top:2px solid ${i === 2 ? c.blue : c.line}">
<p style="margin:0 0 8px;font-size:36px;line-height:46px;font-weight:700;color:${i === 2 ? c.blue : c.ink}">${h(name)}</p>
<p style="margin:0;${body(colour)}">${h(text)}</p></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [-2, -2],
          [e(-2), -2],
          [e(H + 2), H + 2],
          [-2, H + 2],
        ],
        c.night,
      )}
${at(`left:${M}px;top:${M}px;width:560px;${heading(c.snow)}`, 'Who decides the next step?', 'h1')}
${at(`left:${left}px;top:${M}px;width:${W - M - left}px`, rows.map(row).join(''))}`,
    ),
  };
}

/**
 * 3. Everything is YAML: the review step of the installed Task workflow, on Night, with numbered
 * notes on Snow for the lines that matter.
 */
export function slideYaml(kit) {
  const c = paletteOf(kit);
  const codeLeft = 1360;
  const codeTop = 236;
  const lh = 40;
  const k = (t) => `<span style="color:${c.fog}">${h(t)}</span>`;
  const v = (t) => `<span style="color:${c.snow}">${h(t)}</span>`;
  const hi = (t) => `<span style="color:${c.cyan}">${h(t)}</span>`;
  // .nevo/definitions/workflow/task-standard.yaml, lines 22–48; title, labels, purpose and
  // results left out. Values are unchanged.
  const lines = [
    [`${k('- id: ')}${v('review')}`],
    [`${k('  executors: ')}${hi('[agent, human]')}`, 1],
    [`${k('  archetype: ')}${hi('reviewer')}`, 2],
    [k('  transitions:')],
    [`${k('    - id: ')}${v('approved')}`],
    [`${k('      to: ')}${v('{ terminal: completed }')}`],
    [`${k('    - id: ')}${v('changes-requested')}`, 3],
    [`${k('      to: ')}${v('{ step: implement }')}`],
    [`${k('      feedback: ')}${hi('required')}`],
    [`${k('      continuation: ')}${hi('auto')}`],
    [`${k('    - id: ')}${v('escalated')}`, 4],
    [`${k('      escalate: ')}${hi('true')}`],
    [k('returns:')],
    [`${k('  - step: ')}${v('implement')}`, 5],
  ];
  const marker = (n, colour, ground) =>
    `<span style="display:inline-flex;flex:none;width:44px;height:44px;border-radius:22px;align-items:center;justify-content:center;font-size:24px;font-weight:700;color:${colour};background:${ground};font-variant-numeric:tabular-nums">${n}</span>`;
  const code = lines
    .map(
      ([text, n], i) =>
        `${at(`left:${codeLeft}px;top:${codeTop + i * lh}px;font-family:${mono};font-size:25px;line-height:${lh}px;white-space:pre`, text)}${
          n
            ? at(
                `left:${codeLeft - 64}px;top:${codeTop + i * lh - 2}px`,
                marker(n, c.night, c.cyan),
              )
            : ''
        }`,
    )
    .join('');
  const note = (n, text) =>
    `<div style="display:flex;gap:26px;margin-bottom:26px">${marker(n, c.paper, c.blue)}<p style="margin:0;width:720px;font-size:32px;line-height:44px;color:${c.ink}">${h(text)}</p></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.snow, colour: c.ink },
      `${band(960, W + 400, c.night)}
${at(`left:${codeLeft}px;top:${codeTop - 112}px;font-family:${mono};font-size:22px;line-height:34px;color:${c.fog};white-space:nowrap`, `${h('.nevo/definitions/workflow/')}<br><span style="font-size:26px;color:${c.snow}">task-standard.yaml</span>`)}
${code}
${at(`left:${M - 4}px;top:${M}px;width:860px;${heading(c.ink)}`, 'Each step is a few lines of YAML', 'h1')}
${at(
  `left:${M}px;top:340px`,
  note(1, 'Who can run the step: an agent, a person, or either.') +
    note(2, 'Which agent profile, provider and model run it.') +
    note(
      3,
      'Where a result leads, whether it needs feedback, and whether the next step starts on its own.',
    ) +
    note(4, 'When a Task goes back to its Specification.') +
    note(5, 'Which earlier steps a person can send the work back to.'),
)}`,
    ),
  };
}

/**
 * 4. The installed definitions are a starting point. Nevo Blue holds the claim on the left; the
 * definitions folder is set large on Paper to the right.
 */
export function slideAdapt(kit) {
  const c = paletteOf(kit);
  const e = edge(660);
  const left = 1140;
  const entries = [
    ['workflow/', 'steps, executors, transitions, returns'],
    ['task-type/', 'which workflow a kind of Task uses'],
    ['agent-archetype/', 'agent profile, provider and model'],
    ['document-type/', 'documents a Specification can hold'],
  ];
  const entry = ([folder, text]) =>
    `<div style="padding:22px 0 24px;border-top:2px solid ${c.line}"><p style="margin:0 0 4px;font-family:${mono};font-size:34px;line-height:46px;font-weight:600;color:${c.ink}">${h(folder)}</p><p style="margin:0;${body(c.slate)}">${h(text)}</p></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [-2, -2],
          [e(-2), -2],
          [e(H + 2), H + 2],
          [-2, H + 2],
        ],
        c.blue,
      )}
${at(`left:${M}px;top:${M}px;width:820px;${heading(c.paper)}`, 'The installed workflows are a starting point', 'h1')}
${at(
  `left:${M}px;top:420px;width:560px`,
  para(
    'Nevo SpecFlow installs its standard definitions as ordinary files. Edit them, add your own or delete the ones you don’t use.',
    c.paper,
  ) +
    para(
      'The Engine reads only these files. A Specification keeps the definition it started with.',
      c.paper,
    ),
)}
${at(`left:${left}px;top:${M + 4}px;font-family:${mono};font-size:28px;line-height:40px;color:${c.slate}`, h('.nevo/definitions/'))}
${at(`left:${left}px;top:${M + 70}px;width:${W - M - left}px`, entries.map(entry).join(''))}`,
    ),
  };
}

/**
 * 5. The Engine moves the work. Night ground; a Deep Blue plane on the right carries one real
 * sequence from the installed Task workflow.
 */
export function slideEngine(kit) {
  const c = paletteOf(kit);
  const foot = 700;
  const steps = [
    ['Reviewer', 'finishes Review with Changes requested and writes the required feedback.'],
    ['Engine', 'checks the result is one the step declares and sends the Task back to Implement.'],
    ['Engine', 'can start the next Implement attempt on its own, with the feedback in its brief.'],
  ];
  const step = ([who, text], i) =>
    `<div style="display:flex;gap:28px;padding:28px 0 30px;border-top:2px solid ${i ? 'rgba(255,255,255,.18)' : c.cyan}">
<p style="margin:0;flex:none;width:190px;font-size:34px;line-height:48px;font-weight:700;color:${c.cyan}">${h(who)}</p>
<p style="margin:0;${body(c.snow)}">${h(text)}</p></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.night, colour: c.snow },
      `${band(foot, W + 400, c.deep)}
${at(`left:${M}px;top:${M}px;width:760px;${heading(c.snow)}`, 'The Engine moves the work between steps', 'h1')}
${at(
  `left:${M}px;top:420px;width:640px`,
  para(
    'Agents and people work inside a step and finish it with one of the results the step declares.',
    c.snow,
  ) +
    para(
      'The Engine applies the transition and records it. An agent cannot move the work by saying so in chat.',
      c.fog,
    ),
)}
${at(`left:1080px;top:260px;width:${W - M - 1080}px`, steps.map(step).join(''))}`,
    ),
  };
}

/**
 * 6. Context. Paper ground with the copy; a Night plane on the right shows the real Context panel
 * of a Task, enlarged.
 */
export function slideContext(kit, screens) {
  const c = paletteOf(kit);
  const foot = 1000;
  const shot = { x: 1092, y: 226, w: 340, h: 264 };
  const scale = 2;
  const items = [
    'The step’s purpose and instructions, and the handoff from the previous step.',
    'The Task’s context files, as references with checksums and within a size budget.',
    'Documents and notes on the Specification, so the next agent reads what the last one recorded.',
  ];
  const item = (text, i) =>
    `<div style="padding:22px 0 24px;border-top:2px solid ${i ? c.line : c.ink}"><p style="margin:0;${body(c.ink)}">${h(text)}</p></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${band(foot, W + 400, c.night)}
${at(`left:${M}px;top:${M}px;width:880px;${heading(c.ink)}`, 'Each agent gets the context its step needs', 'h1')}
${at(`left:${M}px;top:${M + 190}px;width:820px;${body(c.slate)}`, 'The Engine builds a brief for every agent step:', 'p')}
${at(`left:${M}px;top:${M + 270}px;width:820px`, items.map(item).join(''))}
${crop(screens.task, shot, scale, { left: 1120, top: 250, radius: 12 })}
${at(`left:1120px;top:${250 + shot.h * scale + 28}px;width:640px;font-size:26px;line-height:36px;color:${c.fog}`, 'A Task’s documents and its context list, in the workbench.', 'p')}`,
    ),
  };
}

/**
 * 7. Cost, as mechanisms. Paper ground; a Deep Blue plane low on the left holds a real agent
 * archetype file.
 */
export function slideCost(kit) {
  const c = paletteOf(kit);
  const e = edge(640);
  const top = 400;
  const k = (t) => `<span style="color:${c.fog}">${h(t)}</span>`;
  const v = (t) => `<span style="color:${c.snow}">${h(t)}</span>`;
  const hi = (t) => `<span style="color:${c.cyan}">${h(t)}</span>`;
  // .nevo/definitions/agent-archetype/reviewer.yaml, lines 3 and 7–13. Values are unchanged.
  const code = [
    `${k('id: ')}${v('reviewer')}`,
    `${k('sessionPolicy: ')}${v('own')}`,
    `${k('preferredProvider: ')}${hi('claude')}`,
    k('providers:'),
    `${k('  - provider: ')}${v('codex')}`,
    `${k('  - provider: ')}${v('claude')}`,
    `${k('    model: ')}${hi('claude-opus-5-5')}`,
    `${k('  - provider: ')}${v('antigravity')}`,
  ].join('<br>');
  const point = (title, text) =>
    `<div style="padding:24px 0 26px;border-top:2px solid ${c.line}"><p style="margin:0 0 6px;font-size:36px;line-height:46px;font-weight:700;color:${c.ink}">${h(title)}</p><p style="margin:0;${body(c.slate)}">${h(text)}</p></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [-2, top],
          [e(top), top],
          [e(H + 2), H + 2],
          [-2, H + 2],
        ],
        c.deep,
      )}
${at(`left:${M}px;top:${M}px;width:1600px;${heading(c.ink)}`, 'Two ways to spend less on agents', 'h1')}
${at(`left:${M}px;top:${top + 70}px;font-family:${mono};font-size:20px;line-height:30px;color:${c.fog}`, h('.nevo/definitions/agent-archetype/reviewer.yaml'))}
${at(`left:${M}px;top:${top + 130}px;font-family:${mono};font-size:28px;line-height:46px;white-space:pre`, code)}
${at(
  `left:1060px;top:${top - 60}px;width:${W - M - 1060}px`,
  point(
    'A model per step',
    'Each agent archetype names its provider and model. Routine steps can use a smaller model, review a stronger one.',
  ) +
    point(
      'Less repeated context',
      'A continued session gets only the parts of its brief that are new or changed. In our own use, a resent attempt used to repeat 94% of its brief.',
    ),
)}`,
    ),
  };
}

/**
 * 8. Parallel work in worktrees. Night ground; Nevo Blue rises from the lower left; the worktree
 * table reads in mono on Night.
 */
export function slideWorktrees(kit) {
  const c = paletteOf(kit);
  const e = edge(-60);
  const seam = 640;
  const rows = [
    ['packaging/', 'feature/core-1237-packaging'],
    ['admission/', 'feature/ui-1234-admission'],
    ['access-policy/', 'feature/rt-1235-access-policy'],
  ];
  const row = ([folder, branch], i) =>
    `<div style="display:flex;white-space:nowrap;padding:20px 0 22px;border-top:2px solid ${i ? 'rgba(255,255,255,.18)' : c.cyan};font-family:${mono};font-size:26px;line-height:40px"><span style="flex:none;width:270px;color:${c.snow}">${h(folder)}</span><span style="color:${c.fog}">${h(branch)}</span></div>`;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.night, colour: c.snow },
      `${plane(
        [
          [-2, seam],
          [e(seam) + 900, seam],
          [e(H + 2) + 900, H + 2],
          [-2, H + 2],
        ],
        c.blue,
      )}
${at(`left:${M}px;top:${M}px;width:900px;${heading(c.snow)}`, 'Parallel work, each Specification in its own worktree', 'h1')}
${at(
  `left:${M}px;top:${seam + 70}px;width:720px`,
  para(
    'Agents on different Specifications run at the same time. Tasks of one Specification share its checkout and take turns.',
    c.paper,
    0,
  ),
)}
${at(`left:1060px;top:${M + 6}px;font-family:${mono};font-size:26px;line-height:36px;color:${c.fog}`, h('my-repo-worktrees/'))}
${at(`left:1060px;top:${M + 60}px;width:${W - M - 1060}px`, rows.map(row).join(''))}
${at(
  `left:1060px;top:${seam + 70}px;width:${W - M - 1060}px;${body(c.fog)}`,
  'Branch names follow your pattern; the default is feature/{key}-{slug}. You set how many agents run at once; the default is 3.',
  'p',
)}`,
    ),
  };
}

/**
 * 9. People decide where the workflow says so. Paper above; the real Specifications list, light
 * theme, sits on a Night plane below, cropped to the Requires attention group.
 */
export function slidePeople(kit, screens) {
  const c = paletteOf(kit);
  const seam = 470;
  const shot = { x: 284, y: 186, w: 828, h: 286 };
  const scale = 1.6;
  const shotLeft = 560;

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${plane(
        [
          [-2, seam],
          [W + 2, seam],
          [W + 2, H + 2],
          [-2, H + 2],
        ],
        c.night,
      )}
${band(-1200, 380, c.mist, -2, seam)}
${at(`left:${M}px;top:${M}px;width:820px;${heading(c.ink)}`, 'People decide where your workflow asks them to', 'h1')}
${at(
  `left:1020px;top:${M + 6}px;width:${W - M - 1020}px`,
  para(
    'A step can be for agents, people or both, and a transition can wait for a person instead of continuing.',
    c.ink,
    18,
  ) +
    para(
      'In the installed Specification workflow, only a person accepts the delivered work.',
      c.slate,
      0,
    ),
)}
${crop(screens.listLight, shot, scale, { left: shotLeft, top: seam + 40, radius: 12 })}
${at(`left:${M}px;top:${seam + 50}px;width:420px;${body(c.snow)}`, 'Work waiting for someone is listed first, with the step to start.', 'p')}`,
    ),
  };
}

/**
 * 10. What you run and how to start. Paper on the left with the accessible logo; Nevo Blue on the
 * right carries the real Specification Overview, light theme.
 */
export function slideStart(kit, screens) {
  const c = paletteOf(kit);
  const foot = 820;
  const shot = { x: 296, y: 196, w: 754, h: 268 };
  const scale = 1.3;
  const facts = [
    'You host the workbench and CLI. Definitions and records live in your Git repository.',
    'Agent steps run with Claude Code today. Codex and Antigravity are listed but not yet verified end to end.',
    'Public builds are not out yet. Install from source, then run:',
  ];

  return {
    width: W,
    height: H,
    html: frame(
      { width: W, height: H, ground: c.paper, colour: c.ink },
      `${band(foot, W + 400, c.blue)}
${at(`left:${M}px;top:${M}px;width:740px;${heading(c.ink)}`, 'Try it on your own repository', 'h1')}
${at(`left:${M}px;top:320px;width:700px`, facts.map((text) => para(text, c.ink, 22)).join(''))}
${at(`left:${M}px;top:800px;font-family:${mono};font-size:32px;line-height:46px;color:${c.ink}`, 'nevo-specflow init<br>nevo-specflow start')}
${kit.logo('horizontal-colour-on-light-accessible', { height: 48, style: `position:absolute;left:${M}px;bottom:${M - 40}px` })}
${crop(screens.overviewLight, shot, scale, { left: 880, top: 300, radius: 12 })}`,
    ),
  };
}

/** The deck in order. */
export function deck(kit, screens) {
  return [
    { name: 'slide-01-cover', ...slideCover(kit) },
    { name: 'slide-02-difference', ...slideDifference(kit) },
    { name: 'slide-03-yaml', ...slideYaml(kit) },
    { name: 'slide-04-adapt', ...slideAdapt(kit) },
    { name: 'slide-05-engine', ...slideEngine(kit) },
    { name: 'slide-06-context', ...slideContext(kit, screens) },
    { name: 'slide-07-cost', ...slideCost(kit) },
    { name: 'slide-08-worktrees', ...slideWorktrees(kit) },
    { name: 'slide-09-people', ...slidePeople(kit, screens) },
    { name: 'slide-10-start', ...slideStart(kit, screens) },
  ];
}
