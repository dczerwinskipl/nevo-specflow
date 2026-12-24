import type { Preview } from '@storybook/react-vite';
import { ThemeProvider, type ThemeName } from '@nevo/ui';
import { createElement } from 'react';
import './preview.css';

const STORY_THEME_STORAGE_KEY = 'nevo-storybook.theme';

// Inter is shipped by the design system with font-display: swap, so the first paint may use the
// fallback face. Stories that measure geometry, and Chromatic snapshots, must start from the real
// metrics: load one Latin and one Latin Extended (Polish) sample, then wait for the font set.
async function loadShippedFonts(): Promise<void> {
  await Promise.all([
    document.fonts.load('400 14px Inter', 'Abc'),
    document.fonts.load('400 14px Inter', 'ąćęłńóśźż'),
    document.fonts.load('italic 400 14px Inter', 'Abc'),
    document.fonts.load('italic 400 14px Inter', 'ąćęłńóśźż'),
  ]);
  await document.fonts.ready;
}

const preview: Preview = {
  loaders: [loadShippedFonts],
  globalTypes: {
    theme: {
      description: 'Nevo theme',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'dark', title: 'Dark' },
          { value: 'light', title: 'Light' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'dark' },
  decorators: [
    (Story, { globals }) => {
      const theme: ThemeName = globals.theme === 'light' ? 'light' : 'dark';
      // The toolbar owns the theme. The provider applies it to <html> (the canvas follows) and
      // serves stories that read or change it; a story's own choice lasts until the next render.
      try {
        window.localStorage.setItem(STORY_THEME_STORAGE_KEY, theme);
      } catch {
        // Without storage the provider starts from its default preference.
      }

      return createElement(ThemeProvider, {
        key: theme,
        storageKey: STORY_THEME_STORAGE_KEY,
        defaultPreference: theme,
        children: createElement(Story),
      });
    },
  ],
  parameters: {
    layout: 'centered',
    // The page shows the theme's own canvas (`html` paints `--color-canvas`).
    backgrounds: { disable: true },
    controls: { expanded: true },
    chromatic: {
      disableSnapshot: true,
      modes: { dark: { theme: 'dark' }, light: { theme: 'light' } },
    },
    options: {
      storySort: {
        order: [
          'Nevo UI',
          [
            'Brand',
            'Foundations',
            'Layout',
            'Actions',
            'Forms',
            'Navigation',
            'Data',
            'Content',
            'Feedback',
            'Surfaces',
            'Overlays',
            'Patterns',
            '*',
          ],
          'SpecFlow',
          ['Components', 'Features', 'Screens', '*'],
          'Examples',
          ['CRM', '*'],
          '*',
        ],
      },
    },
    a11y: {
      test: 'error',
      options: {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      },
    },
  },
};

export default preview;
