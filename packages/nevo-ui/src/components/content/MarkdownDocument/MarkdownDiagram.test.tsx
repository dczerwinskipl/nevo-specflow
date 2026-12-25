// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, useAppWorkspace } from '../../../app/shell/AppShell';
import { MarkdownDocument } from './MarkdownDocument';
import { withFreshIds } from './mermaidDiagram';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (id: string, source: string) => ({
    svg: `<svg id="${id}" viewBox="0 0 400 200"><text>${source.length}</text></svg>`,
    diagramType: 'flowchart',
  })),
}));
vi.mock('mermaid', () => ({ default: mermaid }));

const fence = (body: string, language = 'mermaid') => `\`\`\`${language}\n${body}\n\`\`\``;

beforeEach(() => {
  // The scroll regions measure themselves; jsdom has no layout.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('MarkdownDocument diagrams', () => {
  it('keeps diagrams flat without overriding their generated SVG styles', async () => {
    mermaid.render.mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" id="filtered" role="img" viewBox="0 0 400 200"><style>#filtered .actor{filter:url(#shadow);fill:red}</style><g filter="url(#shadow)" style="filter:blur(2px);opacity:0.5"><text>filter: keep this label</text></g></svg>',
      diagramType: 'sequence',
    });
    render(<MarkdownDocument diagrams source={fence('sequenceDiagram\n A->>B: Hello')} />);
    const diagram = await screen.findByRole('img', { name: 'Diagram' });
    expect(diagram.querySelector('svg')?.getAttribute('role')).toBeNull();
    expect(diagram.querySelector('[filter]')).toBeNull();
    expect(diagram.querySelector('style')?.textContent).not.toContain('filter:');
    expect(diagram.querySelector('style')?.textContent).toContain('fill:red');
    expect(diagram.querySelector('g')?.style.filter).toBe('');
    expect(diagram.querySelector('g')?.style.opacity).toBe('0.5');
    expect(diagram.querySelector('text')?.textContent).toBe('filter: keep this label');
  });

  it('keeps every fence as code unless diagrams are asked for', () => {
    const { container } = render(<MarkdownDocument source={fence('flowchart LR\n  a --> b')} />);

    expect(container.querySelector('pre')?.textContent?.trim()).toBe('flowchart LR\n  a --> b');
    expect(mermaid.render).not.toHaveBeenCalled();
  });

  it('draws each mermaid fence with strict settings and its own id, other fences stay code', async () => {
    render(
      <MarkdownDocument
        diagrams
        sourceLines
        source={[
          fence('flowchart LR\n  a --> b'),
          fence('const a = 1;', 'ts'),
          fence('graph TD\n  c'),
        ].join('\n\n')}
      />,
    );

    // The code shows while the diagram is drawn.
    expect(screen.getAllByRole('group', { name: 'Code block' })).toHaveLength(3);
    const diagrams = await screen.findAllByRole('img', { name: 'Diagram' });

    expect(diagrams).toHaveLength(2);
    expect(diagrams[0]!.querySelector('svg')).not.toBeNull();
    expect(screen.getAllByRole('group', { name: 'Code block' })).toHaveLength(1);
    // The drawn block keeps its source line for the edit/preview scroll position.
    const region = screen.getAllByRole('group', { name: 'Diagram' })[0]!;
    expect(region.closest('[data-source-line]')?.getAttribute('data-source-line')).toBe('1');
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: 'base',
      }),
    );
    const ids = mermaid.render.mock.calls.map(([id]) => id);
    expect(new Set(ids).size).toBe(2);
    expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), 'flowchart LR\n  a --> b');
  });

  it('keeps the code with a quiet note when a diagram cannot be drawn', async () => {
    mermaid.render.mockRejectedValueOnce(new Error('Parse error on line 1'));
    render(
      <MarkdownDocument
        diagrams
        labels={{ diagramFailed: 'Nie udało się narysować diagramu' }}
        source={fence('flowchart ->')}
      />,
    );

    expect(await screen.findByText('Nie udało się narysować diagramu')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Code block' }).textContent?.trim()).toBe(
      'flowchart ->',
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(document.body.textContent).not.toContain('Parse error');
  });

  it('zooms with the keyboard and the controls, resets, and opens a copy full screen', async () => {
    render(<MarkdownDocument diagrams source={fence('flowchart LR\n  a --> b')} />);
    await screen.findByRole('img', { name: 'Diagram' });
    const region = screen.getByRole('group', { name: 'Diagram' });
    const scale = () => Number(region.getAttribute('data-diagram-scale'));
    const reset = screen.getByRole('button', { name: 'Fit diagram' });

    // A small diagram opens at its natural size; it cannot be zoomed out further.
    expect(scale()).toBe(1);
    expect(reset).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Zoom out' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(region, { key: '+' });
    expect(scale()).toBe(1.25);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(scale()).toBeCloseTo(1.5625);
    expect(reset).toHaveProperty('disabled', false);
    fireEvent.keyDown(region, { key: '0' });
    expect(scale()).toBe(1);
    // Ctrl+key and plain letters are left to the browser.
    fireEvent.keyDown(region, { key: '+', ctrlKey: true });
    expect(scale()).toBe(1);
    // At the fitted view an arrow moves nothing, so it is left to scroll the page.
    expect(fireEvent.keyDown(region, { key: 'ArrowDown' })).toBe(true);
    fireEvent.keyDown(region, { key: '+' });
    expect(fireEvent.keyDown(region, { key: 'ArrowRight' })).toBe(false);
    fireEvent.keyDown(region, { key: '0' });

    fireEvent.click(screen.getByRole('button', { name: 'Open diagram full screen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Diagram' });
    await within(dialog).findByRole('img', { name: 'Diagram' });
    // Full screen shows a copy under fresh ids without drawing again: no id is on the page twice.
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(dialog.querySelector('svg')?.id).not.toBe(region.querySelector('svg')?.id);
    // Its own zoom; Fit returns to the start view.
    const full = within(dialog).getByRole('group', { name: 'Diagram' });
    const startScale = full.getAttribute('data-diagram-scale');
    fireEvent.keyDown(full, { key: '+' });
    expect(full.getAttribute('data-diagram-scale')).not.toBe(startScale);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fit diagram' }));
    expect(full.getAttribute('data-diagram-scale')).toBe(startScale);
  });

  it('draws arriving text once its fence is closed, and keeps that drawing as the text grows', async () => {
    const arriving = (source: string) => <MarkdownDocument diagrams="message" source={source} />;
    const body = '```mermaid\nflowchart LR\n  a --> b';
    const { rerender } = render(arriving(`Intro\n\n${body}`));
    rerender(arriving(`Intro\n\n${body}\n\`\``));
    await act(async () => Promise.resolve());
    expect(screen.getByRole('group', { name: 'Code block' })).toBeTruthy();
    expect(mermaid.render).not.toHaveBeenCalled();

    rerender(arriving(`Intro\n\n${body}\n\`\`\``));
    await screen.findByRole('img', { name: 'Diagram' });
    const region = screen.getByRole('group', { name: 'Diagram' });
    const drawing = region.querySelector('svg');
    fireEvent.keyDown(region, { key: '+' });

    // Text below, another diagram still arriving: the first keeps its element and its zoom.
    rerender(arriving(`Intro\n\n${body}\n\`\`\`\n\nMore text\n\n${body}`));
    await act(async () => Promise.resolve());
    expect(screen.getByRole('group', { name: 'Diagram' })).toBe(region);
    expect(region.querySelector('svg')).toBe(drawing);
    expect(region.getAttribute('data-diagram-scale')).toBe('1.250');
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a longer fence around backticks', '````mermaid\ngraph TD\n```\n````', true],
    ['tildes', '~~~mermaid\ngraph TD\n~~~', true],
    ['a list item', '- item\n\n  ```mermaid\n  graph TD\n  ```', true],
    ['a quote', '> ```mermaid\n> graph TD\n> ```', true],
    ['a shorter closing line', '````mermaid\ngraph TD\n```', false],
    ['another marker', '```mermaid\ngraph TD\n~~~', false],
    ['the opening line alone', '```mermaid', false],
  ])('knows whether the fence is closed: %s', async (_name, source, closed) => {
    render(<MarkdownDocument diagrams="message" source={source} />);
    await act(async () => Promise.resolve());
    expect(mermaid.render).toHaveBeenCalledTimes(closed ? 1 : 0);
  });

  it('keeps a diagram with an image as code in a message, and draws it in a document', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" id="pictured" viewBox="0 0 400 200"><g><image href="https://example.com/a.png"/></g></svg>';
    mermaid.render.mockResolvedValue({ svg, diagramType: 'flowchart' });
    const source = fence('flowchart LR\n  a@{ img: "https://example.com/a.png" }');
    const { container, rerender } = render(<MarkdownDocument diagrams="message" source={source} />);
    await screen.findByText('Diagram could not be rendered');
    expect(container.querySelector('image')).toBeNull();
    expect(screen.getByRole('group', { name: 'Code block' })).toBeTruthy();

    rerender(<MarkdownDocument diagrams source={source} />);
    await screen.findByRole('img', { name: 'Diagram' });
    expect(container.querySelector('image')).not.toBeNull();
  });

  it('opens a link in the drawing in a new tab, and an anchor on the page', async () => {
    mermaid.render.mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" id="links" viewBox="0 0 400 200"><a href="https://example.com/"><text>away</text></a><a href="#x"><text>here</text></a></svg>',
      diagramType: 'flowchart',
    });
    render(<MarkdownDocument diagrams source={fence('flowchart LR\n  a --> b')} />);
    const away = (await screen.findByText('away')).closest('a')!;
    expect(away.getAttribute('target')).toBe('_blank');
    expect(away.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByText('here').closest('a')!.hasAttribute('target')).toBe(false);
  });

  it('opens full screen on a tap of a finger, not on a mouse click or a link in the drawing', async () => {
    mermaid.render.mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" id="linked" viewBox="0 0 400 200"><a href="#x"><text>link</text></a><g><text>node</text></g></svg>',
      diagramType: 'flowchart',
    });
    render(<MarkdownDocument diagrams source={fence('flowchart LR\n  a --> b')} />);
    await screen.findByRole('img', { name: 'Diagram' });
    const press = (target: Element, pointerType: string) => {
      const down = new MouseEvent('pointerdown', { bubbles: true, button: 2 });
      Object.defineProperty(down, 'pointerType', { value: pointerType });
      fireEvent(target, down);
      fireEvent.click(target);
    };

    press(screen.getByText('node'), 'mouse');
    press(screen.getByText('link'), 'touch');
    expect(screen.queryByRole('dialog')).toBeNull();
    press(screen.getByText('node'), 'touch');
    expect(await screen.findByRole('dialog', { name: 'Diagram' })).toBeTruthy();
  });

  it('captures the mouse for a drag only, so a click reaches a link in the drawing', async () => {
    render(<MarkdownDocument diagrams source={fence('flowchart LR\n  a --> b')} />);
    await screen.findByRole('img', { name: 'Diagram' });
    const region = screen.getByRole('group', { name: 'Diagram' });
    const capture = vi.fn();
    region.setPointerCapture = capture;
    const mouse = (type: string, clientX: number) =>
      fireEvent(region, new MouseEvent(type, { bubbles: true, button: 0, buttons: 1, clientX }));

    mouse('pointerdown', 100);
    mouse('pointermove', 102);
    expect(capture).not.toHaveBeenCalled();
    mouse('pointermove', 110);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('zooms on a pinch whose fingers are on two shapes, and not with a finger outside the drawing', async () => {
    mermaid.render.mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" id="shapes" viewBox="0 0 400 200"><g><text>one</text></g><g><text>two</text></g></svg>',
      diagramType: 'flowchart',
    });
    render(<MarkdownDocument diagrams source={fence('flowchart LR\n  a --> b')} />);
    await screen.findByRole('img', { name: 'Diagram' });
    const region = screen.getByRole('group', { name: 'Diagram' });
    const scale = () => region.getAttribute('data-diagram-scale');
    const pinch = (first: Element, second: Element) => {
      const fingers = (apart: number) => ({
        touches: [
          { target: first, clientX: 100 - apart, clientY: 50 },
          { target: second, clientX: 100 + apart, clientY: 50 },
        ],
      });
      fireEvent.touchStart(first, fingers(20));
      fireEvent.touchMove(first, fingers(40));
      fireEvent.touchEnd(first, { touches: [] });
    };

    const start = scale();
    pinch(screen.getByText('one'), document.body);
    expect(scale()).toBe(start);
    pinch(screen.getByText('one'), screen.getByText('two'));
    expect(scale()).not.toBe(start);
  });

  it('renames every id of a copied drawing, and only its own prefix', () => {
    const svg =
      '<svg id="nevo-markdown-diagram-1"><style>#nevo-markdown-diagram-1 .a{}</style>' +
      '<g id="nevo-markdown-diagram-1-node"/><g id="nevo-markdown-diagram-12"/></svg>';
    const copy = withFreshIds(svg);
    const fresh = /<svg id="([^"]+)"/.exec(copy)![1]!;

    expect(fresh).not.toBe('nevo-markdown-diagram-1');
    expect(copy).toContain(`#${fresh} .a`);
    expect(copy).toContain(`id="${fresh}-node"`);
    expect(copy).toContain('id="nevo-markdown-diagram-12"');
  });

  it('keeps the last drawing while the source changes, draws the latest once it is still for 500 ms', async () => {
    vi.useFakeTimers();
    const flush = async () => {
      await act(async () => Promise.resolve());
      await act(async () => Promise.resolve());
    };

    const typed = (body: string) => (
      <MarkdownDocument diagrams source={fence(`flowchart LR\n  ${body}`)} />
    );
    const { rerender } = render(typed('a --> b'));
    await flush();
    const region = () => screen.getByRole('group', { name: 'Diagram' });
    fireEvent.keyDown(region(), { key: '+' });
    expect(region().getAttribute('data-diagram-scale')).toBe('1.250');

    // Typing: the last drawing stays, zoom kept; no failure note and no new drawing yet.
    rerender(typed('a -->'));
    rerender(typed('a --> c'));
    expect(region().getAttribute('data-diagram-scale')).toBe('1.250');
    expect(screen.queryByText('Diagram could not be rendered')).toBeNull();
    await act(async () => vi.advanceTimersByTime(499));
    expect(mermaid.render).toHaveBeenCalledTimes(1);

    // Still for 500 ms: only the latest source is drawn, once, into the same viewer.
    await act(async () => vi.advanceTimersByTime(1));
    await flush();
    expect(mermaid.render).toHaveBeenCalledTimes(2);
    expect(mermaid.render).toHaveBeenLastCalledWith(expect.any(String), 'flowchart LR\n  a --> c');
    expect(region().getAttribute('data-diagram-scale')).toBe('1.250');

    // A source that cannot be drawn replaces the drawing with its code and the note.
    mermaid.render.mockRejectedValueOnce(new Error('Parse error'));
    rerender(typed('a -->'));
    await act(async () => vi.advanceTimersByTime(500));
    await flush();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Diagram could not be rendered')).toBeTruthy();
    vi.useRealTimers();
  });
});

describe('a full-screen diagram in the application shell', () => {
  /** Two layouts with the document in another tree, as `AppWorkspace` renders them at its split. */
  function Layouts() {
    const wide = (useAppWorkspace().availableWidth ?? 0) >= 840;
    const article = <MarkdownDocument diagrams source={fence('flowchart LR\n  a --> b')} />;

    return wide ? <section data-testid="wide">{article}</section> : article;
  }

  it('stays open when the phone is turned, and the layout follows once it closes', async () => {
    let width = 390;
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(0, 0, width, 800));

    try {
      render(
        <AppShell navigation={<nav aria-label="Product">Navigation</nav>}>
          <Layouts />
        </AppShell>,
      );
      await screen.findByRole('img', { name: 'Diagram' });
      fireEvent.click(screen.getByRole('button', { name: 'Open diagram full screen' }));
      screen.getByRole('dialog');

      width = 844;
      await act(async () => {
        observers.forEach((notify) => notify());
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      screen.getByRole('dialog');
      expect(screen.queryByTestId('wide')).toBeNull();

      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await waitFor(() => screen.getByTestId('wide'));
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      rect.mockRestore();
    }
  });
});
