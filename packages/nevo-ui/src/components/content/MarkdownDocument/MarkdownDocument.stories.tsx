import type { Meta, StoryObj } from '@storybook/react-vite';
import { MarkdownDocument } from './MarkdownDocument';

const sample = `# Design system document

A reusable Markdown renderer uses **existing typography roles** and [safe links](https://example.com).

## Lists and task state

- Compact document rhythm
- Existing semantic tokens
- [x] Read-only completed task
- [ ] Read-only pending task

### Code

Inline \`code\` stays compact.

\`\`\`ts
export function resolve(value: number) {
  return Math.max(0, value);
}
\`\`\`

> Blockquotes use the existing muted-content hierarchy.

| Item | State |
| --- | --- |
| Parser | Ready |
| Styling | Ready |
`;

const meta = {
  title: 'Nevo UI/Content/MarkdownDocument',
  component: MarkdownDocument,
  args: {
    source: sample,
  },
} satisfies Meta<typeof MarkdownDocument>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Narrow: Story = {
  render: (args) => (
    <div className="w-[26rem] max-w-full">
      <MarkdownDocument {...args} />
    </div>
  ),
};

/** Body text at the small size of a dense row around it (a history entry's feedback). */
export const CompactText: Story = {
  args: { textSize: 'compact' },
  render: (args) => (
    <div className="w-[26rem] max-w-full text-body-sm">
      <p className="text-content-muted">Today, 12:35 · Attempt 1</p>
      <MarkdownDocument {...args} />
    </div>
  ),
  play: ({ canvasElement }) => {
    const paragraph = canvasElement.querySelector('p + div p');
    assert(paragraph?.className.includes('text-body-sm'), 'Paragraphs use the small body text.');
    const cell = canvasElement.querySelector('td span');
    assert(cell?.className.includes('text-body-sm'), 'Table cells use the small body text.');
  },
};

/** Headings inside a dense row (an agent note's body): never larger than the row's title. */
export const CompactHeadings: Story = {
  args: { textSize: 'compact', headingSize: 'compact' },
  render: (args) => (
    <div className="w-[26rem] max-w-full text-body-sm">
      <p className="text-title-sm text-content-primary">A row title</p>
      <MarkdownDocument {...args} />
    </div>
  ),
  play: ({ canvasElement }) => {
    const h2 = canvasElement.querySelector('h2');
    assert(h2 && !h2.className.includes('border-b'), 'A compact level-2 heading has no divider.');
  },
};

export const RawHtmlIsNotEnabled: Story = {
  args: {
    source: '<script>alert("nope")</script>\n\n<strong>Raw HTML is not enabled.</strong>',
  },
};

export const ProductLinkRenderer: Story = {
  args: {
    source:
      'Open [src/app.ts](./src/app.ts) in the contextual file preview, or visit [docs](https://example.com).',
    renderLink: ({ children, href, title }) =>
      href?.startsWith('./') ? (
        <button
          className="text-content-link underline underline-offset-2 hover:text-content-link-hover"
          data-workspace-reference={href}
          title={title}
          type="button"
        >
          {children}
        </button>
      ) : undefined,
  },
};

export const BlockedImages: Story = {
  args: {
    source:
      'A workspace image: ![Diagram](./diagram.png)\n\nA remote image: ![Logo](https://example.com/logo.png)\n\nText stays readable around blocked images.',
    renderImage: ({ alt }) => (
      <span className="my-3 block text-content-muted">{`Image not shown: ${alt ?? ''}`}</span>
    ),
  },
};

/** The product owns `chart:` addresses: a block on a line of its own, the name inside a text. */
export const Embeds: Story = {
  args: {
    source:
      'Orders grew in March:\n![Orders by month](chart:orders)\nThe text goes on, and names ![Orders by month](chart:orders) again.',
    embeds: {
      owns: (src) => src.startsWith('chart:'),
      render: ({ alt }) => (
        <figure className="rounded-composite border border-border-default bg-surface-subtle p-4 text-body-md text-content-primary">
          {alt}
        </figure>
      ),
    },
  },
};

export const EmbeddedUnderViewTitle: Story = {
  args: { source: '# Section below a view title\n\n## Subsection', headingOffset: 1 },
};

const wideTable = `| Id | Rule | Input | Success | Rejection | Message | Owner | Changed | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R-001 | Completeness of the description | Title, description, criteria | Task continues | Task returns to its author with a list of gaps | Complete the missing fields before submitting again | Platform | 2026-03-02 | Presence only, not language quality. |
| R-002 | Conformance | Requirement id, spec revision | Task continues | Task rejected with the spec revision | https://example.invalid/a/very/long/address/without/any/spaces/that/must/wrap/or/scroll | Product | 2026-03-09 | Compared by stable id. |

| Left | Centre | Right |
| :--- | :---: | ---: |
| a | b | 1 |
| a longer cell | mid | 1 250,00 |
`;

const longCode = `Prose before the code.

\`\`\`ts
const value = 'a very long single line that cannot wrap and must scroll horizontally inside its own region instead of widening the page: ' + 'x'.repeat(200);
\`\`\`

\`\`\`
no language tag
\`\`\`
`;

const lists = `- one
  - two
    - three
      - four with a very long text that has to wrap inside its own indent without leaving the column
- [x] done
- [ ] todo
  - [x] nested done
  - [ ] nested todo

1. ordered
   - mixed
2. ordered again
   1. sub
   2. sub two

1. Step with a table:

   | A | B |
   | - | - |
   | 1 | 2 |
`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * Polls until `read` is truthy, up to 12 s (Mermaid loads on first use and CI renders slower; no
 * storybook/test import in the design-system package).
 */
async function until<T>(read: () => T | null | undefined | false): Promise<T> {
  for (let attempt = 0; attempt < 240; attempt++) {
    const value = read();
    if (value) {
      return value;
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error('Timed out.');
}

function overflowOf(element: Element) {
  return element.scrollWidth - element.clientWidth;
}

function frameOf(canvasElement: HTMLElement) {
  const frame = canvasElement.querySelector('[data-testid="frame"]');
  assert(frame, 'The story frame should render.');

  return frame;
}

const frame = (args: Parameters<typeof MarkdownDocument>[0], width = '22rem') => (
  <div className="max-w-full" data-testid="frame" style={{ width }}>
    <MarkdownDocument {...args} />
  </div>
);

export const WideTableScrollsInsideItsRegion: Story = {
  args: { source: wideTable },
  render: (args) => frame(args),
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, canvasElement }) => {
    const regions = await canvas.findAllByRole('group', { name: 'Table' });
    assert(regions.length === 2, 'Both tables should be named scroll groups.');
    const [wide, narrow] = regions;
    assert(wide && narrow, 'Tables should render.');
    assert(wide.getAttribute('tabindex') === '0', 'A table region must be keyboard focusable.');
    assert(overflowOf(wide) > 0, 'The wide table should scroll horizontally inside its region.');
    // The page (the story frame) never grows: only the table region scrolls.
    assert(overflowOf(frameOf(canvasElement)) <= 0, 'The page must not overflow.');
    const cell = Array.from(narrow.querySelectorAll('td')).find(
      (item) => item.textContent === '1 250,00',
    );
    assert(cell && getComputedStyle(cell).textAlign === 'right', 'Alignment should be honoured.');
  },
};

export const CodeBlocksScrollHorizontally: Story = {
  args: { source: longCode },
  render: (args) => frame(args),
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, canvasElement }) => {
    const blocks = await canvas.findAllByRole('group', { name: 'Code block' });
    assert(blocks.length === 2, 'Both code blocks should be named scroll groups.');
    assert(overflowOf(blocks[0]!) > 0, 'The long line should scroll inside its block.');
    assert(overflowOf(blocks[1]!) <= 0, 'A short block should not scroll.');
    assert(overflowOf(frameOf(canvasElement)) <= 0, 'The page must not overflow.');
  },
};

export const TaskAndNestedLists: Story = {
  args: { source: lists },
  render: (args) => frame(args),
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, canvasElement }) => {
    const done = await canvas.findAllByRole('checkbox', { name: 'Completed task' });
    const open = canvas.getAllByRole('checkbox', { name: 'Incomplete task' });
    assert(done.length === 2 && open.length === 2, 'Task states should be exposed.');
    assert(overflowOf(frameOf(canvasElement)) <= 0, 'The page must not overflow.');
  },
};

export const LongDocument: Story = {
  args: {
    source: Array.from(
      { length: 6 },
      (_, index) =>
        `## Section ${index + 1}

${sample}

${wideTable}
${longCode}
${lists}
---
`,
    ).join('\n'),
  },
  render: (args) => frame(args, '26rem'),
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { name: 'Section 6' });
    assert(overflowOf(frameOf(canvasElement)) <= 0, 'The page must not overflow.');
  },
};

export const LocalizedRegionLabels: Story = {
  args: {
    source: [wideTable, '```ts', 'const a = 1;', '```'].join('\n'),
    labels: { table: 'Tabela', codeBlock: 'Blok kodu' },
  },
  tags: ['contract', '!autodocs'],
  play: async ({ canvas }) => {
    const tables = await canvas.findAllByRole('group', { name: 'Tabela' });
    assert(tables.length === 2, 'Table labels should be localized.');
    assert(canvas.getByRole('group', { name: 'Blok kodu' }), 'Code label should be localized.');
  },
};

const diagrams = `## Runtime

\`\`\`mermaid
flowchart LR
  person([Person])
  subgraph host["Long-lived host"]
    http["HTTP server<br/>/api + built UI"] --> features["Runtime features"]
    features --> engine["Engine (library)"]
    features --> store[("Session store<br/>SQLite, worker thread")]
  end
  browser["Browser: UI"]
  providers["Provider CLIs<br/>(child processes)"]
  git[("Git repository<br/>Project Home + worktrees")]
  person --> browser
  browser -- "HTTP JSON + SSE" --> http
  features -- "spawn, stdio, process tree" --> providers
  engine --> git
  providers -- "work in the bound workspace" --> git
\`\`\`

## Saving a document

\`\`\`mermaid
sequenceDiagram
  participant UI
  participant Runtime
  participant Git
  UI->>Runtime: Save (expected revision)
  Runtime->>Git: Commit
  Git-->>Runtime: New revision
  Runtime-->>UI: Saved
\`\`\`

## A diagram with a mistake

\`\`\`mermaid
flowchart LR
  a -->
\`\`\`
`;

/**
 * Fenced `mermaid` blocks drawn as diagrams (`diagrams`): Mermaid loads on the first one, themed
 * from the design tokens. A wide diagram fits the column down to 10 px text and pans beyond; a
 * small one keeps its natural size. Zoom, fit and full screen sit above each drawing; Ctrl/Cmd +
 * wheel or pinch zoom, a drag pans, and the focused drawing answers `+`, `-`, the arrows and `0`.
 * One that cannot be drawn keeps its code with a quiet note.
 */
export const Diagrams: Story = {
  args: { source: diagrams, diagrams: true },
  render: (args) => frame(args, '40rem'),
  play: async ({ canvas, canvasElement, userEvent }) => {
    // Both valid diagrams drawn (findAll would settle on the first one; CI renders slower).
    await until(() => canvas.queryAllByRole('img', { name: 'Diagram' }).length === 2);
    await canvas.findByText('Diagram could not be rendered', undefined, { timeout: 12000 });
    assert(canvas.getByRole('group', { name: 'Code block' }), 'The broken diagram keeps its code.');
    assert(!/syntax error/i.test(canvasElement.textContent ?? ''), 'No Mermaid error graphic.');
    assert(!document.querySelector('[id^="dnevo-markdown-diagram"]'), 'No leftover render node.');
    const [flowchart] = canvas.getAllByRole('group', { name: 'Diagram' });
    assert(flowchart, 'The flowchart should have its zoom region.');
    const scale = () => Number(flowchart.dataset.diagramScale);
    const fitted = scale();
    assert(fitted >= 10 / 14 - 0.001 && fitted < 1, 'The wide flowchart fits down to 10 px text.');
    await userEvent.click(canvas.getAllByRole('button', { name: 'Zoom in' })[0]!);
    assert(scale() > fitted, 'Zoom in enlarges the drawing.');
    assert(overflowOf(frameOf(canvasElement)) <= 0, 'The page must not overflow.');
    const open = canvas.getAllByRole('button', { name: 'Open diagram full screen' })[0]!;
    await userEvent.click(open);
    // The dialog is portalled out of the canvas; it shows its own copy of the diagram.
    await until(() => document.querySelector('[role="dialog"] [role="img"] svg'));
    await userEvent.keyboard('{Escape}');
    await until(
      () => document.activeElement === open && !document.querySelector('[role="dialog"]'),
    );
  },
};
