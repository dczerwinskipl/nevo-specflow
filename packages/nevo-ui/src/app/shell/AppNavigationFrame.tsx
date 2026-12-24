import type { ReactNode } from 'react';
import { designLayerMetadata } from '@nevo/figma-capture/metadata';

import { ScrollArea } from '../../components/layout/ScrollArea';
import { Separator } from '../../components/layout/Separator';
import { APP_NAVIGATION_INLINE_PADDING } from '../workspace/workspaceSizing';

export interface AppNavigationFrameProps {
  /** The product logo. The Drawer draws its close button beside it. */
  readonly brand: ReactNode;
  /** The part that scrolls: `NavigationList` with `NavigationRow` items, and any other content. */
  readonly children: ReactNode;
  /** Stays at the bottom, one line high: usually an `AccountMenu`. */
  readonly footer: ReactNode;
  /** Names the navigation landmark. */
  readonly label: string;
}

/** The content of `AppShell`'s `navigation`, the same in the persistent column and the Drawer. */
export function AppNavigationFrame({ brand, children, footer, label }: AppNavigationFrameProps) {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={{ paddingInline: APP_NAVIGATION_INLINE_PADDING }}
      {...designLayerMetadata({ layer: 'product-navigation' })}
    >
      <div
        className="shrink-0 py-5 pr-12"
        data-app-navigation-region="brand"
        {...designLayerMetadata({ layer: 'brand' })}
      >
        {brand}
      </div>
      <Separator />
      <nav
        aria-label={label}
        className="flex min-h-0 flex-1 flex-col"
        {...designLayerMetadata({ layer: 'navigation-links' })}
      >
        {/* The list already holds focusable links: no extra Tab stop and no extra landmark. */}
        <ScrollArea className="min-h-0 flex-1" contentClassName="py-4" tabIndex={-1}>
          {children}
        </ScrollArea>
      </nav>
      <Separator />
      <div
        // The shared shell footer height (also a page's pinned footer): one line across the shell.
        className="box-content flex h-shell-footer shrink-0 items-center"
        data-app-navigation-region="footer"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        {...designLayerMetadata({ layer: 'account-footer' })}
      >
        {footer}
      </div>
    </div>
  );
}
