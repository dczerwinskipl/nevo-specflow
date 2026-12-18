import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Where a stacked (phone) layout shows the viewer's controls, as the Documents screen shows its
 * own: in the screen's header, and in the floating navigation row that takes the header's place
 * once it has scrolled away (`SecondaryScreenDefinition.header` / `compactNavigation`). The
 * workspace renders both outside the viewer; each renders an empty element here, and the viewer
 * portals its one set of controls into them, so the controls keep the viewer's state.
 */
export interface ChangesChrome {
  /** The header's element: a stacked header that shows the screen's own content. */
  readonly header: HTMLElement | null;
  /**
   * The floating navigation row's element, beside Back: rendered only where a stacked layout's
   * page scrolls, so its presence is that layout.
   */
  readonly floating: HTMLElement | null;
  readonly setHeader: (element: HTMLElement | null) => void;
  readonly setFloating: (element: HTMLElement | null) => void;
  /**
   * A pane's header names the screen "Changes", without the commit: the viewer is pushed onto a
   * history or replaces Now, or is the only root tab. False while a root-tab strip shows instead,
   * whose tab reads "Changes · 37ca67b" (the workspace then does not render the screen's header).
   */
  readonly headerWithoutCommit: boolean;
  readonly setHeaderWithoutCommit: (shown: boolean) => void;
}

/** The chrome of one screen entry (`useData` of the Changes stack: header and viewer share it). */
export function useChangesChrome(): ChangesChrome {
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const [floating, setFloating] = useState<HTMLElement | null>(null);
  const [headerWithoutCommit, setHeaderWithoutCommit] = useState(false);

  return useMemo(
    () => ({
      header,
      floating,
      setHeader,
      setFloating,
      headerWithoutCommit,
      setHeaderWithoutCommit,
    }),
    [header, floating, headerWithoutCommit],
  );
}

/**
 * The files pill and the diff actions in the header and in the floating row: the Documents
 * screen's layout (`DocumentStackHeader`, `DocumentCompactNavigation`), the pill beside Back and
 * the actions at the end; in the floating row each is one Glass group.
 *
 * Where the header shows the Secondary's root tabs instead (a desktop window narrowed to the
 * stacked layout with Context and this tab open; a phone pushes the viewer and has no tab strip),
 * the workspace replaces the screen's header content with the tab strip; the pill and the
 * actions are then the list's first row, right under the header, until the floating row takes
 * over.
 */
export function StackedControls({
  chrome,
  pill,
  actions,
}: {
  readonly chrome: ChangesChrome;
  readonly pill: ReactNode;
  readonly actions: ReactNode;
}) {
  const row = (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <div className="min-w-0 flex-1">{pill}</div>
      <div className="flex shrink-0 items-center">{actions}</div>
    </div>
  );

  return (
    <>
      {chrome.header ? (
        createPortal(row, chrome.header)
      ) : (
        // The header's 12 px inset; the pill's own padding puts its icon on the identity's 16 px.
        <div className="flex h-12 items-center px-3" data-changes-controls="">
          <div className="min-w-0 flex-1">{row}</div>
        </div>
      )}
      {chrome.floating
        ? createPortal(
            <>
              <div className="mobile-floating-navigation__group min-w-0 max-w-full px-0.5">
                {pill}
              </div>
              <div className="mobile-floating-navigation__group shrink-0 gap-0.5 px-1">
                {actions}
              </div>
            </>,
            chrome.floating,
          )
        : null}
    </>
  );
}
