import type { ReactNode } from 'react';
import { Icon, type IconGlyph } from '@nevo/ui';

/**
 * How a link to a thing of the product looks inside text and values, in a Session's messages and in
 * Settings: the link colour, an underline and the icon of what it opens. The element is the caller's
 * (a router link, or a button that opens a panel).
 */
export const iconLinkClassName =
  'inline-flex cursor-pointer items-baseline gap-1 rounded-control-inline text-left text-content-link underline decoration-border-strong underline-offset-2 hover:text-content-link-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring';

/**
 * The content of such a link. The icon stands at the first line when the text takes several, and code
 * in the text (a path) looks like the link it is part of.
 */
export function IconLinkContent({ icon, children }: { icon?: IconGlyph; children: ReactNode }) {
  return (
    <>
      {icon ? (
        <span className="flex h-[1lh] shrink-0 items-center self-start opacity-80">
          <Icon name={icon} size="sm" />
        </span>
      ) : null}
      <span className="[&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit">
        {children}
      </span>
    </>
  );
}
