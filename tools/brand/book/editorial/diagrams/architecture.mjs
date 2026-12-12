// Architecture diagram (documentation register): how the parts of Nevo SpecFlow relate, read
// left to right from the person to the Git repository. Derived from docs/architecture/overview.md
// (process boundaries, responsibility boundaries, where state lives) and the README.
//
// Encoding: numbered layers as columns; one box per process or store; Nevo Blue marks one thing,
// the path every change to Specifications, Tasks and workflow runs takes (through the Engine).
import { block, diagramTheme, elbow, fragment, markers, PAD, stroke, text } from './theme.mjs';

export const architectureSize = { width: 1344, height: 700 };

const COL = {
  people: { x: 0, w: 160 },
  surfaces: { x: 224, w: 208 },
  host: { x: 504, w: 244 },
  core: { x: 820, w: 220 },
  repo: { x: 1112, w: 232 },
};
const ROW = { top: 56, body: 236, bottom: 616 };

/**
 * Options: `theme` 'light' | 'dark'; `background` paints the ground behind it.
 */
export function architectureDiagram(kit, { theme = 'light', background = false } = {}) {
  const t = diagramTheme(kit, theme);
  const { width: W, height: H } = architectureSize;
  const svg = [];
  const html = [];
  const small = `font-size:13px;line-height:18px;color:${t.muted}`;
  const right = (col) => COL[col].x + COL[col].w;

  svg.push(`<defs>${markers(t, { main: t.main, flow: t.muted })}</defs>`);

  const box = (x, y, w, hgt, { fill = t.surface, colour = t.strong, dash } = {}) =>
    svg.push(
      `<rect x="${x + 0.75}" y="${y + 0.75}" width="${w - 1.5}" height="${hgt - 1.5}" rx="10" fill="${fill}" stroke="${colour}" stroke-width="1.25"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`,
    );
  const node = (x, y, w, hgt, title, lines, options = {}) => {
    box(x, y, w, hgt, options);
    html.push(
      block(
        x + 16,
        y + 14,
        w - 28,
        `<p style="margin:0;font-size:17px;line-height:22px;font-weight:600;letter-spacing:-.01em">${text(title)}</p>${lines
          .map(
            (line) =>
              `<p style="margin:${line.gap ?? 6}px 0 0;${small};${line.style ?? ''}">${line.html ?? text(line.text)}</p>`,
          )
          .join('')}`,
      ),
    );
  };

  const command = (value) => `<span style="color:${t.text};font-weight:500">${text(value)}</span>`;
  const arrow = (
    points,
    { main = false, labelAt, label: value, labelWidth = 80, align = 'center' } = {},
  ) => {
    svg.push(
      stroke(t, elbow(points, 10), {
        colour: main ? t.main : t.muted,
        width: main ? 3 : 1.5,
        head: main ? 'main' : 'flow',
      }),
    );
    if (value) {
      html.push(
        block(labelAt[0], labelAt[1], labelWidth, text(value), `${small};text-align:${align}`),
      );
    }
  };

  // Layer headings.
  const heading = (col, number, value) =>
    html.push(
      block(
        COL[col].x,
        0,
        COL[col].w + 40,
        `<span style="font-variant-numeric:tabular-nums;color:${t.muted};margin-right:8px">${number}</span>${text(value)}`,
        'font-size:14px;line-height:20px;font-weight:600',
      ),
    );
  heading('people', 1, 'People');
  heading('surfaces', 2, 'Surfaces');
  heading('host', 3, 'Host');
  heading('core', 4, 'Core');
  heading('repo', 5, 'Git repository');
  svg.push(stroke(t, `M0,32 L${W},32`, { colour: t.line, width: 1 }));

  // 1 People.
  const person = { y: ROW.body, h: 184 };
  node(COL.people.x, person.y, COL.people.w, person.h, 'Person', [
    {
      text: 'The owner and the team. They use the workbench day to day, and the CLI to set up, start and recover.',
    },
  ]);
  const agent = { y: 512, h: ROW.bottom - 512 };
  node(COL.people.x, agent.y, COL.people.w, agent.h, 'Coding agent', [
    { text: 'Started by a person, outside SpecFlow.' },
  ]);

  // 2 Surfaces.
  const ui = { y: ROW.body, h: 124 };
  node(COL.surfaces.x, ui.y, COL.surfaces.w, ui.h, 'SpecFlow UI', [
    { text: 'The workbench in the browser. Built into the product and served by the Runtime.' },
  ]);
  const cli = { y: 488, h: ROW.bottom - 488 };
  node(COL.surfaces.x, cli.y, COL.surfaces.w, cli.h, 'CLI', [
    { html: command('nevo-specflow <command>'), gap: 4 },
    { text: 'Set-up, inspection and the same Specification, Task and workflow commands.' },
  ]);

  // 3 Host.
  const runtime = { y: ROW.body, h: 236 };
  node(COL.host.x, runtime.y, COL.host.w, runtime.h, 'Runtime', [
    { html: command('nevo-specflow start'), gap: 4 },
    { html: 'HTTP API with live updates (SSE)', gap: 14, style: `color:${t.text}` },
    { html: 'Sign-in and roles', gap: 4, style: `color:${t.text}` },
    { html: 'Agent sessions and their SQLite store', gap: 4, style: `color:${t.text}` },
    { html: 'Operation progress', gap: 4, style: `color:${t.text}` },
    { text: 'A long-running process you host.', gap: 14 },
  ]);
  const providers = { y: ROW.top, h: 124 };
  node(COL.host.x, providers.y, COL.host.w, providers.h, 'Agent providers', [
    { html: 'Claude Code, Codex, Antigravity', gap: 4, style: `color:${t.text}` },
    { text: 'Provider CLI processes. They edit files in the workspace with their own tools.' },
  ]);

  // 4 Core: the Engine, with the Workflow Kernel inside it (a library, not a process).
  const engine = { y: ROW.body, h: ROW.bottom - ROW.body };
  node(COL.core.x, engine.y, COL.core.w, engine.h, 'SpecFlow Engine', [
    {
      text: 'Owns every product operation: Specifications, Tasks, documents, commits, definitions and workspaces.',
    },
    { text: 'A library. The Runtime and each CLI command run it in their own process.' },
  ]);
  const kernel = { x: COL.core.x + 16, y: engine.y + engine.h - 148, w: COL.core.w - 32, h: 132 };
  node(
    kernel.x,
    kernel.y,
    kernel.w,
    kernel.h,
    'Workflow Kernel',
    [{ text: 'Runs any workflow definition: positions, attempts and what happens next.' }],
    { fill: t.quiet, colour: t.line },
  );

  // 5 Git repository: three kinds of state, by who writes them and whether they are committed.
  const repo = { y: ROW.top, h: ROW.bottom - ROW.top };
  box(COL.repo.x, repo.y, COL.repo.w, repo.h, { fill: t.quiet, colour: t.line });
  const section = (y, hgt, title, body) => {
    box(COL.repo.x + 12, y, COL.repo.w - 24, hgt);
    html.push(
      block(
        COL.repo.x + 26,
        y + 12,
        COL.repo.w - 48,
        `<p style="margin:0;font-size:15px;line-height:20px;font-weight:600">${text(title)}</p><p style="margin:6px 0 0;${small}">${body}</p>`,
      ),
    );
  };

  const ws = { y: ROW.top + 12, h: 236 };
  section(
    ws.y,
    ws.h,
    'Workspace',
    `The checkout or a worktree bound to the Specification: your code, the Specification and Task documents, and the workflow run records in ${command('.execution')}.`,
  );
  const defs = { y: ws.y + ws.h + 12, h: 156 };
  section(
    defs.y,
    defs.h,
    'Definitions',
    `Workflow, Task type and agent definitions in ${command('.nevo/definitions/')}, and ${command('.nevo/config.yaml')}. Committed; the Engine runs what they define.`,
  );
  const local = { y: defs.y + defs.h + 12, h: ROW.bottom - 12 - (defs.y + defs.h + 12) };
  section(local.y, local.h, 'Local state', 'Registry, locks and journals. Not committed.');

  // Connections. Draw order: lines first, boxes are opaque above them.
  const lineY = { ui: ui.y + 44, cli: cli.y + 64 };
  arrow([
    [right('people'), lineY.ui],
    [COL.surfaces.x, lineY.ui],
  ]);
  const gapX = right('people') + 32;
  arrow([
    [right('people'), person.y + person.h - 40],
    [gapX, person.y + person.h - 40],
    [gapX, cli.y + 36],
    [COL.surfaces.x, cli.y + 36],
  ]);
  arrow([
    [right('people'), cli.y + 92],
    [COL.surfaces.x, cli.y + 92],
  ]);
  arrow(
    [
      [right('surfaces'), lineY.ui],
      [COL.host.x, lineY.ui],
    ],
    {
      label: 'HTTP, SSE',
      labelAt: [right('surfaces'), lineY.ui - 24],
      labelWidth: COL.host.x - right('surfaces'),
    },
  );
  arrow(
    [
      [COL.host.x + 64, runtime.y],
      [COL.host.x + 64, providers.y + providers.h],
    ],
    {
      label: 'starts',
      labelAt: [COL.host.x + 76, providers.y + providers.h + 18],
      labelWidth: 80,
      align: 'left',
    },
  );
  arrow(
    [
      [right('host'), providers.y + 64],
      [COL.repo.x + 12, providers.y + 64],
    ],
    {
      label: 'edit files',
      labelAt: [right('host') + 16, providers.y + 40],
      labelWidth: 120,
      align: 'left',
    },
  );
  arrow(
    [
      [right('host'), runtime.y + 160],
      [COL.core.x, runtime.y + 160],
    ],
    {
      main: true,
    },
  );
  arrow(
    [
      [right('surfaces'), lineY.cli],
      [COL.core.x, lineY.cli],
    ],
    { main: true },
  );
  arrow(
    [
      [right('core'), ws.y + ws.h - 40],
      [COL.repo.x + 12, ws.y + ws.h - 40],
    ],
    {
      main: true,
      label: 'writes',
      labelAt: [right('core'), ws.y + ws.h - 66],
      labelWidth: COL.repo.x + 12 - right('core'),
    },
  );
  arrow(
    [
      [right('core'), defs.y + 70],
      [COL.repo.x + 12, defs.y + 70],
    ],
    {
      label: 'reads',
      labelAt: [right('core'), defs.y + 46],
      labelWidth: COL.repo.x + 12 - right('core'),
    },
  );
  arrow([
    [right('core'), local.y + 50],
    [COL.repo.x + 12, local.y + 50],
  ]);

  // Key.
  const keyY = H - 40;
  svg.push(
    stroke(t, `M${COL.host.x},${keyY + 10} L${COL.host.x + 36},${keyY + 10}`, {
      colour: t.main,
      width: 3,
      head: 'main',
    }),
  );
  html.push(
    block(
      COL.host.x + 48,
      keyY,
      W - COL.host.x - 48,
      'Every change to Specifications, Tasks and workflow runs goes through the Engine.',
      `font-size:14px;line-height:20px;color:${t.text}`,
    ),
  );

  return {
    width: W + 2 * PAD,
    height: H + 2 * PAD,
    title: 'How the parts of Nevo SpecFlow fit together',
    html: fragment(t, {
      width: W,
      height: H,
      label:
        'Nevo SpecFlow architecture: a person uses the SpecFlow UI in the browser and the CLI. The UI talks to the Runtime over HTTP and SSE. The Runtime and the CLI both run the SpecFlow Engine, which reads the workflow definitions committed in the repository, runs them with the Workflow Kernel and writes the workspace. The Runtime starts agent provider processes that edit workspace files.',
      svg: svg.join(''),
      html: html.join(''),
      background,
    }),
  };
}
