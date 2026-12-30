import type { ComponentType } from 'react';
import type { ChangesIdentity } from './identity/identity';
import type { ChangesSource } from './source';
import type { ChangesToolbarActionsProps } from './toolbar/ChangesHead';
import type { ChangesFreshness } from './toolbar/Freshness';
import type { ChangesChrome } from './toolbar/stackedChrome';

/** One code line (`text-code-md`'s line height, 1.25rem), in px. */
export const CODE_LINE_HEIGHT = 20;

/**
 * What the host has under each open file. `isRead`: its diff, or why it has none, stands above it on
 * the screen. A component of its own, so that it alone follows what the host knows.
 */
export type FileFooter = ComponentType<{ readonly path: string; readonly isRead: boolean }>;

/** What a host that asks about each file says of them, where the viewer shows them. */
export interface HostParts {
  readonly FileFooter: FileFooter;
  /** At the end of a file's row in Jump to file: an icon with its name. */
  readonly RowState: ComponentType<{ readonly path: string }>;
  /** Of all files together, after their counts in Jump to file. */
  readonly Summary: ComponentType;
}

/**
 * The viewer's element, the element that scrolls it (itself, or a stacked layout's page) and how
 * much of the scroller's top the page's floating navigation row covers.
 */
export interface ScrollFrame {
  readonly viewer: HTMLElement | null;
  readonly scroller: HTMLElement | null;
  readonly covered: () => number;
}

export interface ViewerFrame extends ScrollFrame {
  readonly width: number;
  readonly viewportLines: number;
  readonly narrow: boolean;
  readonly sheet: boolean;
  /**
   * A stacked layout's header and floating row hold the controls; `null` in a pane, where the
   * list has its sticky toolbar and sticky file headers.
   */
  readonly stacked: ChangesChrome | null;
  readonly toolbar: Omit<ChangesToolbarActionsProps, 'anyExpanded' | 'onToggleAll'>;
  /** The host's identity of what is shown and its source: the pane's toolbar names them. */
  readonly identity: ChangesIdentity;
  readonly source: ChangesSource;
  /** The pane's header names only the screen (no tab names the commit): the toolbar shows the sha. */
  readonly showSha: boolean;
  /** See `ChangesViewerProps.namedByHost`. */
  readonly namedByHost: boolean;
  /** A live source's: when it was read, and Refresh. */
  readonly freshness: ChangesFreshness | undefined;
}
