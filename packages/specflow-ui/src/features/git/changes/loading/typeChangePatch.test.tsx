// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { DiffPane } from '../diff/DiffPane';
import { ZWSP } from '../diff/wrapBreaks';
import { typeChangeAsOneSection } from './typeChangePatch';

/** Git's patch of a three-line text file that became a symbolic link to `target.txt`. */
const fileToSymlink = [
  'diff --git a/tc b/tc',
  'deleted file mode 100644',
  'index 1234567..0000000',
  '--- a/tc',
  '+++ /dev/null',
  '@@ -1,3 +0,0 @@',
  '-alpha line',
  '-beta line',
  '-gamma line',
  'diff --git a/tc b/tc',
  'new file mode 120000',
  'index 0000000..89abcde',
  '--- /dev/null',
  '+++ b/tc',
  '@@ -0,0 +1 @@',
  '+target.txt',
  '\\ No newline at end of file',
  '',
].join('\n');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('typeChangeAsOneSection', () => {
  it('joins the deletion and the creation into one hunk', () => {
    expect(typeChangeAsOneSection(fileToSymlink)).toBe(
      [
        'diff --git a/tc b/tc',
        '--- a/tc',
        '+++ b/tc',
        '@@ -1,3 +1,1 @@',
        '-alpha line',
        '-beta line',
        '-gamma line',
        '+target.txt',
        '\\ No newline at end of file',
        '',
      ].join('\n'),
    );
  });

  it('keeps an empty side at line 0, and a one-section patch as it is', () => {
    const emptyToLink = fileToSymlink.replace(/^@@ -1,3 \+0,0 @@\n(?:-.*\n){3}/mu, '');
    expect(typeChangeAsOneSection(emptyToLink)).toContain('@@ -0,0 +1,1 @@\n+target.txt');

    const plain = fileToSymlink.split(/^(?=diff --git )/mu)[0]!;
    expect(typeChangeAsOneSection(plain)).toBe(plain);
  });

  it('renders the removed lines and the new target in both diff modes', () => {
    stubLayoutApis();
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0));
    // jsdom has no canvas; the renderer measures its line numbers on one.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText: (text: string) => ({ width: text.length * 8 }),
    } as unknown as CanvasRenderingContext2D);

    for (const mode of ['unified', 'split'] as const) {
      render(
        <ThemeProvider defaultPreference="light" storageKey={`type-change-${mode}`}>
          <DiffPane
            path="tc"
            patch={typeChangeAsOneSection(fileToSymlink)}
            mode={mode}
            wrap={false}
            narrow={false}
            label={`Diff ${mode}`}
            estimatedHeight={120}
          />
        </ThemeProvider>,
      );
      const text = screen
        .getByRole('region', { name: `Diff ${mode}` })
        .textContent?.replaceAll(ZWSP, '');
      expect(text).toContain('gamma line');
      expect(text).toContain('target.txt');
    }
  });
});
