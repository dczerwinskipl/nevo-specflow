// Architecture diagram (documentation register): the parts of Nevo SpecFlow, who owns what, and
// what passes between them, read left to right from people to the Git repository. Derived from
// docs/architecture/overview.md (process boundaries, responsibility boundaries, where state lives).
//
// Encoding: one column per layer; a framed component lists the parts it owns as short chips; no
// sentences inside the drawing, the few notes sit under their column. Nevo Blue marks one thing:
// the path every change to Specifications, Tasks and workflow runs takes, through the Engine.
import { block, diagramTheme, elbow, fragment, markers, PAD, stroke, text } from './theme.mjs';

export const architectureSize = { width: 1296, height: 568 };

const MONO = 'ui-monospace,Consolas,monospace';

const COL = {
  people: { x: 0, w: 128, head: 'People' },
  entry: { x: 172, w: 204, head: 'Entry points' },
  host: { x: 456, w: 288, head: 'Host' },
  core: { x: 808, w: 220, head: 'Core' },
  repo: { x: 1112, w: 184, head: 'Git repository' },
};

/**
 * Options: `theme` 'light' | 'dark'; `background` paints the ground behind it.
 */
export function architectureDiagram(kit, { theme = 'light', background = false } = {}) {
  const t = diagramTheme(kit, theme);
  const { width: W, height: H } = architectureSize;
  const svg = [];
  const html = [];
  const small = `font-size:13px;line-height:18px;color:${t.muted}`;
  const flow = { colour: t.muted, width: 1.5, head: 'flow' };
  const main = { colour: t.main, width: 3, head: 'main' };

  svg.push(`<defs>${markers(t, { main: t.main, flow: t.muted })}</defs>`);

  const rect = (x, y, w, hgt, { fill = t.surface, colour = t.strong, width = 1.25 } = {}) =>
    svg.push(
      `<rect x="${x + width / 2}" y="${y + width / 2}" width="${w - width}" height="${hgt - width}" rx="8" fill="${fill}" stroke="${colour}" stroke-width="${width}"/>`,
    );
  const title = (x, y, w, name, sub, { mono = false } = {}) =>
    html.push(
      block(
        x,
        y,
        w,
        `<p style="margin:0;font-size:16px;line-height:20px;font-weight:600;letter-spacing:-.01em">${text(name)}</p>${sub ? `<p style="margin:3px 0 0;${small}${mono ? `;font-family:${MONO};font-size:12px;color:${t.text}` : ''}">${text(sub)}</p>` : ''}`,
      ),
    );
  const node = (x, y, w, hgt, name, sub, options = {}) => {
    rect(x, y, w, hgt, options);
    title(x + 14, y + 10, w - 24, name, sub, options);
  };

  const chip = (x, y, w, value) => {
    svg.push(
      `<rect x="${x}" y="${y}" width="${w}" height="32" rx="6" fill="${t.quiet}" stroke="none"/>`,
    );
    html.push(
      block(x + 12, y, w - 20, text(value), 'font-size:14px;line-height:32px;font-weight:500'),
    );
  };

  const tag = (x, y, w, value, style = '') =>
    html.push(block(x, y, w, text(value), `${small};${style}`));
  const right = (c) => COL[c].x + COL[c].w;

  // Column heads.
  for (const c of Object.values(COL)) {
    html.push(
      block(
        c.x,
        0,
        c.w + 40,
        text(c.head),
        `font-size:12px;line-height:16px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:${t.muted}`,
      ),
    );
  }

  // The repository frame first: relations end inside it.
  const repo = { y: 36, h: 388 };
  rect(COL.repo.x, repo.y, COL.repo.w, repo.h, { fill: t.quiet, colour: t.line });

  // Relations next, so boxes sit on top of them.
  const personY = 160;
  const cliY = 388;
  const rowH = 56;
  // Person → UI, Person → CLI, Coding agent → CLI.
  svg.push(
    stroke(t, `M${right('people')},${personY + 28} L${COL.entry.x - 2},${personY + 28}`, flow),
  );
  svg.push(
    stroke(
      t,
      elbow(
        [
          [right('people'), personY + 44],
          [150, personY + 44],
          [150, cliY + 18],
          [COL.entry.x - 2, cliY + 18],
        ],
        8,
      ),
      flow,
    ),
  );
  svg.push(stroke(t, `M${right('people')},${cliY + 40} L${COL.entry.x - 2},${cliY + 40}`, flow));

  // UI → Runtime over HTTP and SSE.
  svg.push(
    stroke(t, `M${right('entry')},${personY + 28} L${COL.host.x - 2},${personY + 28}`, flow),
  );
  tag(right('entry') + 6, personY + 4, 80, 'HTTP, SSE');

  // Runtime starts the agent providers; they edit files in the workspace with their own tools.
  const provider = { y: 36, h: 64 };
  const runtime = { y: 140, h: 232 };
  const startX = COL.host.x + 72;
  svg.push(stroke(t, `M${startX},${runtime.y} L${startX},${provider.y + provider.h + 2}`, flow));
  tag(startX + 10, provider.y + provider.h + 10, 80, 'starts');
  const workspace = { y: 52, h: 100 };
  svg.push(
    stroke(t, `M${right('host')},${provider.y + 40} L${COL.repo.x + 14},${provider.y + 40}`, flow),
  );
  tag(right('host') + 12, provider.y + 16, 120, 'edit files');

  // The blue path: Runtime and CLI call the Engine; the Engine reads and writes the repository.
  const engine = { y: 140, h: 304 };
  svg.push(
    stroke(t, `M${right('host')},${runtime.y + 116} L${COL.core.x - 2},${runtime.y + 116}`, main),
  );
  tag(right('host') + 10, runtime.y + 90, 60, 'calls');
  svg.push(stroke(t, `M${right('entry')},${cliY + 28} L${COL.core.x - 2},${cliY + 28}`, main));
  tag(COL.host.x + 120, cliY + 2, 60, 'calls');
  svg.push(
    stroke(t, `M${right('core')},${engine.y + 150} L${COL.repo.x - 2},${engine.y + 150}`, main),
  );
  html.push(block(right('core') + 10, engine.y + 112, 70, 'reads and<br>writes', small));

  // People.
  node(COL.people.x, personY, COL.people.w, rowH, 'Person', 'Owner or team');
  node(COL.people.x, cliY, COL.people.w, rowH, 'Coding agent', 'Uses the CLI');

  // Entry points.
  node(COL.entry.x, personY, COL.entry.w, rowH, 'SpecFlow UI', 'In the browser');
  node(COL.entry.x, cliY, COL.entry.w, rowH, 'CLI', 'nevo-specflow <command>', { mono: true });

  // Host: the Runtime and the provider processes it manages.
  node(
    COL.host.x,
    provider.y,
    COL.host.w,
    provider.h,
    'Agent providers',
    'Claude Code, Codex, Antigravity',
  );
  rect(COL.host.x, runtime.y, COL.host.w, runtime.h);
  title(COL.host.x + 14, runtime.y + 10, COL.host.w - 24, 'Runtime', 'nevo-specflow start', {
    mono: true,
  });
  [
    'HTTP API and live updates',
    'Sessions and their store',
    'Sign-in and roles',
    'Operation progress',
  ].forEach((value, i) => chip(COL.host.x + 14, runtime.y + 64 + i * 40, COL.host.w - 28, value));

  // Core: the Engine, with the Workflow Kernel inside it.
  rect(COL.core.x, engine.y, COL.core.w, engine.h, { colour: t.edge, width: 2 });
  title(COL.core.x + 14, engine.y + 10, COL.core.w - 24, 'SpecFlow Engine', 'Library');
  ['Specifications, Tasks', 'Documents, commits', 'Definitions', 'Workspaces'].forEach((value, i) =>
    chip(COL.core.x + 14, engine.y + 64 + i * 40, COL.core.w - 28, value),
  );
  node(
    COL.core.x + 14,
    engine.y + 228,
    COL.core.w - 28,
    62,
    'Workflow Kernel',
    'Runs any definition',
    {
      fill: t.quiet,
      colour: t.strong,
    },
  );

  // Git repository: what is stored where.
  const item = (y, hgt, name, sub, mono = false) =>
    node(COL.repo.x + 14, y, COL.repo.w - 28, hgt, name, sub, { mono });
  item(workspace.y, workspace.h, 'Workspace', 'Code, documents, run records');
  item(workspace.y + 128, 100, 'Definitions', '.nevo/definitions/ and config. Committed.');
  item(workspace.y + 256, 100, 'Local state', 'Registry, locks, journals. Not committed.');

  // Notes under the columns: the detail that does not belong in a box.
  const noteY = 472;
  tag(COL.entry.x, noteY, COL.entry.w + 40, 'The CLI works without the Runtime.');
  tag(COL.host.x, noteY, COL.host.w, 'A long-running, self-hosted process.');
  tag(COL.core.x, noteY, COL.core.w + 60, 'The Runtime and each CLI command run their own Engine.');

  // Key.
  const keyY = H - 10;
  svg.push(stroke(t, `M0,${keyY} L34,${keyY}`, { ...main, width: 2.5 }));
  html.push(
    block(
      46,
      keyY - 10,
      900,
      'Every change to Specifications, Tasks and workflow runs goes through the Engine.',
      `font-size:13px;line-height:20px;color:${t.text}`,
    ),
  );

  return {
    width: W + 2 * PAD,
    height: H + 2 * PAD,
    title: 'Nevo SpecFlow architecture',
    html: fragment(t, {
      width: W,
      height: H,
      label:
        'Architecture of Nevo SpecFlow. A person uses the SpecFlow UI in the browser and the CLI; a coding agent uses the CLI. The UI talks to the Runtime over HTTP and SSE. The Runtime, a long-running process started with nevo-specflow start, owns the HTTP API, Sessions and their store, sign-in and roles, and operation progress, and starts the agent providers, which edit files in the workspace. The Runtime and the CLI both call the SpecFlow Engine, a library that owns Specifications, Tasks, documents, commits, definitions and workspaces, with the Workflow Kernel inside it. The Engine reads and writes the Git repository: the workspace, the committed definitions and the local state, which is not committed.',
      svg: svg.join(''),
      html: html.join(''),
      background,
    }),
  };
}
