// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { DiffPane } from './DiffPane';
import { ZWSP } from './wrapBreaks';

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

beforeEach(() => {
  stubLayoutApis();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => clearTimeout(handle));
  // jsdom has no canvas; the renderer measures its line numbers on one.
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

function renderDiff(wrap: boolean) {
  render(
    <ThemeProvider defaultPreference="light" storageKey="diff-pane-test">
      <DiffPane
        path="src/Program.cs"
        patch={patch}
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

describe('DiffPane', () => {
  it('renders the patch on the theme with its estimated height for the browser', () => {
    const region = renderDiff(false);

    expect(region.dataset.diffTheme).toBe('light');
    expect(region.style.containIntrinsicBlockSize).toBe('auto 120px');
    expect(region.textContent?.replaceAll(ZWSP, '')).toContain('options.UseOutbox();');
  });

  it('adds the break opportunities after highlighting: the comment stays one comment', () => {
    const region = renderDiff(false);

    const comment = region.querySelector('.hljs-comment');
    expect(comment?.textContent).toBe(`// see docs/${ZWSP}outbox.${ZWSP}md`);
    expect(region.textContent).toContain(`options.${ZWSP}UseOutbox(`);
  });

  it('hangs each wrapped line at its own indentation', () => {
    const region = renderDiff(true);

    const hangs = [...region.querySelectorAll<HTMLElement>('.diff-line-content-item')].map((item) =>
      item.style.getPropertyValue('--nevo-diff-hang'),
    );
    expect(hangs).toEqual(['2', '6', '6']);
  });
});
