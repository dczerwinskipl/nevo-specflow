import type { ChangesIdentity } from './identity/identity';
import type { ChangesSource } from './source';
import type { ChangesToolbarActionsProps } from './toolbar/ChangesHead';
import type { ChangesFreshness } from './toolbar/Freshness';
import type { ChangesChrome } from './toolbar/stackedChrome';

/** One code line (`text-code-md`'s line height, 1.25rem), in px. */
export const CODE_LINE_HEIGHT = 20;

/** Whether the files of the source are on the screen, each with its diff or why it has none. */
export type ShownFiles = 'reading' | 'shown' | 'unread';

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
