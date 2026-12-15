// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyDocumentTheme,
  readThemePreference,
  renderThemeBootstrapScript,
  resolveTheme,
} from './themePreference';

const root = document.documentElement;

/** Runs code the way the page does: an inline <script> element in jsdom's own window. */
function runInline(code: string) {
  const script = document.createElement('script');
  script.textContent = code;
  document.head.append(script);
  script.remove();
}

function stubLightScheme(matches: boolean) {
  runInline(
    `window.matchMedia = function (media) { return { matches: ${matches}, media: media }; };`,
  );
}

function runBootstrap(defaultPreference?: 'light' | 'dark' | 'system') {
  runInline(renderThemeBootstrapScript({ storageKey: 'test.theme', defaultPreference }));
}

afterEach(() => {
  window.localStorage.clear();
  root.removeAttribute('data-nevo-theme');
  root.style.colorScheme = '';
  vi.restoreAllMocks();
  runInline('delete window.matchMedia;');
});

describe('theme preference', () => {
  it('reads a stored preference and falls back to dark for missing or unknown values', () => {
    const storage = (value: string | null) => ({ getItem: () => value });

    expect(readThemePreference(storage('light'), 'key')).toBe('light');
    expect(readThemePreference(storage('system'), 'key')).toBe('system');
    expect(readThemePreference(storage(null), 'key')).toBe('dark');
    expect(readThemePreference(storage('sepia'), 'key')).toBe('dark');
    expect(
      readThemePreference(
        {
          getItem: () => {
            throw new Error('blocked');
          },
        },
        'key',
      ),
    ).toBe('dark');
  });

  it('resolves System from the colour-scheme preference', () => {
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
    expect(resolveTheme('light', false)).toBe('light');
  });

  it('applies the theme attribute and the colour scheme to the root', () => {
    applyDocumentTheme(root, 'light');

    expect(root.dataset.nevoTheme).toBe('light');
    expect(root.style.colorScheme).toBe('light');
  });

  it('bootstraps the stored theme before the first render, with the same rules', () => {
    stubLightScheme(true);
    runBootstrap();
    expect(root.dataset.nevoTheme).toBe('dark');

    window.localStorage.setItem('test.theme', 'system');
    runBootstrap();
    expect(root.dataset.nevoTheme).toBe('light');
    expect(root.style.colorScheme).toBe('light');

    window.localStorage.setItem('test.theme', 'unknown');
    runBootstrap('light');
    expect(root.dataset.nevoTheme).toBe('light');
  });

  it('keeps the default theme when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    runBootstrap();

    expect(root.dataset.nevoTheme).toBe('dark');
  });
  it('rejects bootstrap inputs that could break out of the inline script', () => {
    expect(() =>
      renderThemeBootstrapScript({ storageKey: 'x</script><script>alert(1)//' }),
    ).toThrow(/storage key/u);
    expect(() =>
      renderThemeBootstrapScript({
        storageKey: 'test.theme',
        defaultPreference: '</script>' as 'dark',
      }),
    ).toThrow(/default theme preference/u);
  });

  it('emits no opening angle bracket that could close the inline script', () => {
    const script = renderThemeBootstrapScript({ storageKey: 'nevo-specflow.theme' });

    expect(script).not.toContain('<');
  });
});
