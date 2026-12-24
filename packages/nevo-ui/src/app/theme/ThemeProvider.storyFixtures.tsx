import type { Decorator } from '@storybook/react-vite';

import { ThemeProvider } from './ThemeProvider';

/**
 * For stories that render theme controls. The Storybook preview provides the theme from the built
 * package, while Nevo UI stories import the source, which has its own React context.
 */
export const withSourceTheme: Decorator = (Story, { globals }) => (
  <ThemeProvider
    defaultPreference={globals.theme === 'light' ? 'light' : 'dark'}
    storageKey="nevo-storybook.theme"
  >
    <Story />
  </ThemeProvider>
);
