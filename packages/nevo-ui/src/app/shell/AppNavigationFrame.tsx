import type { CSSProperties, ReactNode } from 'react';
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
        // The scroller reaches both edges, so its shadow is not cut off and its scrollbar stands in
        // the padding. The padding is inside, on the list.
        className="flex min-h-0 flex-1 flex-col"
        style={{ marginInline: -APP_NAVIGATION_INLINE_PADDING }}
        {...designLayerMetadata({ layer: 'navigation-links' })}
      >
        {/* The list already holds focusable links: no extra Tab stop and no extra landmark. The list
            is as wide as the scroller with its scrollbar (100cqw), so rows keep their width. */}
        <ScrollArea
          className="@container min-h-0 flex-1"
          contentClassName="w-[100cqw] px-(--app-navigation-inline-padding) py-4"
          style={
            {
              '--app-navigation-inline-padding': `${APP_NAVIGATION_INLINE_PADDING}px`,
            } as CSSProperties
          }
          tabIndex={-1}
        >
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
