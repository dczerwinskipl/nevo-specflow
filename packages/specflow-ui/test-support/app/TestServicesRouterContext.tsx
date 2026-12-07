import {
  createMemoryHistory,
  RouterContextProvider,
  type RouterHistory,
} from '@tanstack/react-router';
import { useMemo, type ReactNode } from 'react';
import { createSpecFlowRouter } from '../../src/app/router';
import type { SpecFlowAppServices } from '../../src/services';

/** Test-only real Router context; production does not carry a second services provider. */
export function TestServicesRouterContext({
  services,
  history,
  children,
}: {
  readonly services: SpecFlowAppServices;
  /** The history the router navigates, for a test that checks where it went; a fresh one at `/`. */
  readonly history?: RouterHistory;
  readonly children: ReactNode;
}) {
  const router = useMemo(
    () => createSpecFlowRouter(history ?? createMemoryHistory({ initialEntries: ['/'] }), services),
    [history, services],
  );

  return <RouterContextProvider router={router}>{children}</RouterContextProvider>;
}
