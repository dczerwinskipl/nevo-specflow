import { ThemeProvider } from '@nevo/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';

import { defaultQueryClient } from './app/queryClient';
import { builtInUiModuleRegistry } from './app/ui-modules/builtInUiModules';
import { UiModulesProvider } from './app/ui-modules/UiModulesProvider';
import { AuthQueryCacheBoundary } from './app/AuthQueryCacheBoundary';
import { router } from './app/router';
import { THEME_STORAGE_KEY } from './app/theme';
import { LocalizationProvider } from './i18n';
import { defaultSpecFlowServices } from './services';

export function App() {
  return (
    <QueryClientProvider client={defaultQueryClient}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <AuthQueryCacheBoundary auth={defaultSpecFlowServices.authStore}>
          <LocalizationProvider>
            <ThemeProvider storageKey={THEME_STORAGE_KEY}>
              <RouterProvider router={router} />
            </ThemeProvider>
          </LocalizationProvider>
        </AuthQueryCacheBoundary>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
