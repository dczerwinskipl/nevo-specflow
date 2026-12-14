import type { Preview } from '@storybook/react-vite';
import { ThemeProvider, type ThemeName } from '@nevo/ui';
import { createElement, useLayoutEffect, type ReactNode } from 'react';
import './preview.css';

const STORY_THEME_STORAGE_KEY = 'nevo-storybook.theme';

// Experimental Storybook-only scene overrides. Production tokens remain untouched.
function AmbientPreview({
  ambient,
  workspace,
  children,
}: {
  ambient: string;
  workspace: string;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (ambient !== 'current') {
      root.dataset.nevoAmbient = ambient;
    } else {
      delete root.dataset.nevoAmbient;
    }

    root.dataset.nevoWorkspace = workspace;

    return () => {
      delete root.dataset.nevoAmbient;
      delete root.dataset.nevoWorkspace;
    };
  }, [ambient, workspace]);

  return children;
}

// Inter is shipped by the design system with font-display: swap, so the first paint may use the
// fallback face. Stories that measure geometry, and Chromatic snapshots, must start from the real
// metrics: load one Latin and one Latin Extended (Polish) sample, then wait for the font set.
async function loadShippedFonts(): Promise<void> {
  await Promise.all([
    document.fonts.load('400 14px Inter', 'Abc'),
    document.fonts.load('400 14px Inter', 'ąćęłńóśźż'),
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
    ambient: {
      description: 'Experimental background (Ribbon mesh supports both themes)',
      toolbar: {
        title: 'Ambient',
        items: [
          { value: 'current', title: 'Current' },
          { value: 'deep-graphite', title: 'Deep graphite' },
          { value: 'carbon-relief', title: 'Carbon relief' },
          { value: 'satin-fold', title: 'Satin fold' },
          { value: 'svg-topography', title: 'SVG · Topography' },
          { value: 'ribbon-mesh', title: 'Ribbon mesh' },
          { value: 'ribbon-mesh-soft', title: 'Ribbon mesh · Soft' },
          { value: 'ribbon-mesh-frosted', title: 'Ribbon mesh · Frosted' },
          { value: 'ribbon-mesh-frosted-plain', title: 'Frosted · No sidebar glass' },
          { value: 'ribbon-mesh-smoked', title: 'Ribbon mesh · Smoked' },
        ],
        dynamicTitle: true,
      },
    },
    workspace: {
      description: 'Experimental workspace tint (Balanced and Dense depend on ambient and layout)',
      toolbar: {
        title: 'Workspace',
        items: [
          { value: 'balanced', title: 'Balanced · adaptive' },
          { value: 'clear', title: 'Clear · 30%' },
          { value: 'dense', title: 'Dense · adaptive' },
          { value: 'solid', title: 'Solid · 100%' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'dark', ambient: 'current', workspace: 'balanced' },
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
        children: createElement(AmbientPreview, {
          ambient: String(globals.ambient ?? 'current'),
          workspace: String(globals.workspace ?? 'balanced'),
          children: createElement(Story),
        }),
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
          ['Brand', 'Components', 'Features', 'Screens', '*'],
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
