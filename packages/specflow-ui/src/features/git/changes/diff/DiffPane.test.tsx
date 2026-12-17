// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { DiffPane } from './DiffPane';

/** Every `data.hunks` the renderer was given. */
const given = vi.hoisted(() => ({ hunks: [] as unknown[] }));

vi.mock('@git-diff-view/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@git-diff-view/react')>();
  const DiffView = (props: ComponentProps<typeof actual.DiffView>) => {
    given.hunks.push(props.data?.hunks);

    return <actual.DiffView {...props} />;
  };

  return { ...actual, DiffView };
});

const patch = [
  'diff --git a/src/Program.cs b/src/Program.cs',
  '--- a/src/Program.cs',
  '+++ b/src/Program.cs',
  '@@ -1,2 +1,2 @@',
  ' namespace Identity;',
  '-    options.UseInbox();',
  '+    options.UseOutbox(); // see docs/outbox.md',
  '',
].join('\n');

/** Long names that do not fit a 22-column line: they get in-word opportunities when wrapped. */
const longPatch = [
  'diff --git a/src/Program.cs b/src/Program.cs',
  '--- a/src/Program.cs',
  '+++ b/src/Program.cs',
  '@@ -1,2 +1,2 @@',
  '-    services.AddMessagingInboxConfigurationForTenant(settings);',
  '+    services.AddMessagingOutboxConfigurationForTenant(settings); // keepThisCommentWhole',
  '',
].join('\n');

/** A file whose code holds a zero-width space and a private-use character of its own. */
const ownCharacters = '    var zero​WidthAndPrivateUseCharactersInOneLongName = 1;';
const ownCharactersPatch = [
  'diff --git a/src/Program.cs b/src/Program.cs',
  '--- a/src/Program.cs',
  '+++ b/src/Program.cs',
  '@@ -0,0 +1 @@',
  `+${ownCharacters}`,
  '',
].join('\n');

/**
 * A ResizeObserver that reports nothing by itself and records what it observes. The diff keeps
 * one observer for the scrollers of every diff, created by whichever test renders first: the
 * record outlives a test.
 */
class RecordingObserver {
  static readonly observing = new Map<Element, RecordingObserver>();

  constructor(protected readonly callback: ResizeObserverCallback) {}

  observe(element: Element) {
    RecordingObserver.observing.set(element, this);
  }

  unobserve(element: Element) {
    RecordingObserver.observing.delete(element);
  }

  disconnect = vi.fn();

  /** Reports that `element` was laid out at a new size. */
  report(element: Element) {
    this.callback([{ target: element } as unknown as ResizeObserverEntry], this);
  }
}

/** A ResizeObserver that reports the diff `width` px wide as soon as it observes it. */
function reportWidth(width: number) {
  vi.stubGlobal(
    'ResizeObserver',
    class extends RecordingObserver {
      override observe(element: Element) {
        super.observe(element);
        this.callback(
          [
            {
              contentBoxSize: [{ inlineSize: width, blockSize: 0 }],
            } as unknown as ResizeObserverEntry,
          ],
          this,
        );
      }
    },
  );
}

beforeEach(() => {
  given.hunks = [];
  stubLayoutApis();
  vi.stubGlobal('ResizeObserver', RecordingObserver);
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => clearTimeout(handle));
  // jsdom has no canvas; the renderer measures its line numbers on one, the diff its characters.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderDiff(wrap: boolean, source = patch) {
  render(
    <ThemeProvider defaultPreference="light" storageKey="diff-pane-test">
      <DiffPane
        path="src/Program.cs"
        patch={source}
        mode="unified"
        wrap={wrap}
        narrow={false}
        label="Diff of src/Program.cs"
        estimatedHeight={120}
      />
    </ThemeProvider>,
  );

  return screen.getByRole('region', { name: 'Diff of src/Program.cs' });
}

/** Each code line's highlighted and word-diff tokens: [kind, text]. */
function tokensOf(region: HTMLElement): [string, string][][] {
  return [...region.querySelectorAll('.diff-line-content-item')].map((item) =>
    [...item.querySelectorAll<HTMLElement>('[class*="hljs-"], [data-diff-highlight]')].map(
      (token): [string, string] => [
        token.hasAttribute('data-diff-highlight') ? 'word-diff' : token.className,
        token.textContent ?? '',
      ],
    ),
  );
}

/** A rendered line's HTML without its token and word-diff spans: its text and its `<wbr>`s. */
function withoutSpans(element: Element | null | undefined): string | undefined {
  return element?.innerHTML.replace(/<\/?span[^>]*>/g, '');
}

function codeLines(region: HTMLElement): string[] {
  return [...region.querySelectorAll('[data-template]')].map((line) => line.textContent ?? '');
}

describe('DiffPane', () => {
  it('renders the patch on the theme with its estimated height for the browser', () => {
    const region = renderDiff(false);

    expect(region.dataset.diffTheme).toBe('light');
    expect(region.style.containIntrinsicBlockSize).toBe('auto 120px');
    expect(region.textContent).toContain('options.UseOutbox();');
  });

  it('adds the break opportunities after highlighting as <wbr>: the comment stays one comment', () => {
    const region = renderDiff(false);

    const comment = region.querySelector('.hljs-comment');
    expect(comment?.textContent).toBe('// see docs/outbox.md');
    expect(withoutSpans(comment)).toBe('// see docs/<wbr>outbox.<wbr>md');
  });

  it('hangs each wrapped line at its own indentation', () => {
    const region = renderDiff(true);

    const hangs = [...region.querySelectorAll<HTMLElement>('.diff-line-content-item')].map((item) =>
      item.style.getPropertyValue('--nevo-diff-hang'),
    );
    expect(hangs).toEqual(['2', '6', '6']);
  });

  it('makes a scroller focusable when its table outgrows it, the pane keeping its size', () => {
    const region = renderDiff(false);
    const scroller = region.querySelector<HTMLElement>('.diff-table-scroll-container')!;
    const table = scroller.firstElementChild!;
    const observer = RecordingObserver.observing.get(table);
    expect(observer).toBeDefined();
    expect(scroller.hasAttribute('tabindex')).toBe(false);

    // Lines rendered, or the diff laid out again: only the table inside the scroller grows.
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 900 });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 400 });
    observer?.report(table);
    expect(scroller.tabIndex).toBe(0);

    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 400 });
    observer?.report(scroller);
    expect(scroller.hasAttribute('tabindex')).toBe(false);
  });

  it('breaks long names on the rendered lines only: the renderer gets the patch as read', async () => {
    reportWidth(240);
    const region = renderDiff(true, longPatch);

    await waitFor(() => {
      expect(region.querySelectorAll('wbr[data-nevo-run-break]').length).toBeGreaterThan(0);
    });
    expect(given.hunks.length).toBeGreaterThan(0);
    for (const hunks of given.hunks) {
      expect(hunks).toEqual([longPatch]);
    }

    expect(
      withoutSpans(region.querySelector('[data-template]'))?.replaceAll(
        ' data-nevo-run-break=""',
        '',
      ),
    ).toBe(
      '    services.<wbr>Add<wbr>Messaging<wbr>Inbox<wbr>Configuration<wbr>For<wbr>Tenant(<wbr>settings);',
    );
  });

  it('highlights and compares a long name wrapped exactly as unwrapped', async () => {
    const unwrapped = renderDiff(false, longPatch);
    const expectedTokens = tokensOf(unwrapped);
    const expectedLines = codeLines(unwrapped);
    cleanup();

    reportWidth(240);
    const wrapped = renderDiff(true, longPatch);
    await waitFor(() => {
      expect(wrapped.querySelectorAll('wbr[data-nevo-run-break]').length).toBeGreaterThan(0);
    });

    expect(expectedTokens.flat().map(([kind]) => kind)).toEqual(
      expect.arrayContaining(['hljs-comment', 'word-diff']),
    );
    expect(tokensOf(wrapped)).toEqual(expectedTokens);
    expect(codeLines(wrapped)).toEqual(expectedLines);
  });

  it("copies the file's own U+200B and U+E000 unchanged", async () => {
    reportWidth(240);
    const region = renderDiff(true, ownCharactersPatch);
    await waitFor(() => {
      expect(region.querySelectorAll('wbr[data-nevo-run-break]').length).toBeGreaterThan(0);
    });

    const line = region.querySelector<HTMLElement>('[data-template]')!;
    const range = document.createRange();
    range.selectNodeContents(line);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    // The browser copies the selection as it is: the diff does not change what is copied.
    expect(fireEvent.copy(line)).toBe(true);
    expect(window.getSelection()?.toString()).toBe(ownCharacters);
    expect(line.textContent).toBe(ownCharacters);
  });
});
