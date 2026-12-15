/*
 * The geometry of a tree pane (the Documents explorer, the documentation reader), measured from
 * the pane's inner edge: blocks at 8 px, the search field's border at 12 px (`TreeSearchBar`), and
 * the text column at 16 px, where row content, notes, result titles and the empty result start.
 */

/** Context blocks: vertical inset and 12 px between parts; each owns its inline inset. */
export const treePaneContentClassName = 'grid content-start gap-3 py-2';

/** The inline inset every block of the pane carries itself (8 px). */
export const treePaneBlockClassName = 'px-2';

/** A text block on the pane's text column: the block inset plus 8 px (16 px). */
export const treePaneTextClassName = 'px-4';

/** The scrolling content: status, messages, then rows/results or the empty result, 4 px apart. */
export const treeBlockClassName = 'grid min-w-0 gap-1';
