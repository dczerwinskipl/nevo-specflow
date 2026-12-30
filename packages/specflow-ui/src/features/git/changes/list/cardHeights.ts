import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { patchNeed } from '../loading/patchNeed';
import type { RendererGeometry } from '../loading/rendererWindow';
import { expectedDiffHeight } from '../loading/skeleton';
import type { DiffPresentation } from './FileBody';
import { folderOf } from './pathShortening';

/** A file header's height: one line, or two under 640 px for a file in a folder. */
const HEADER_HEIGHT = 40;
const TWO_LINE_HEADER_HEIGHT = 48;
/** One muted line in place of a diff, and the same with its button. */
const LINE_HEIGHT = 44;
const LINE_WITH_ACTION_HEIGHT = 52;

/** How a card is shown: what its height depends on beside its file. */
export interface CardLayout {
  readonly presentation: DiffPresentation;
  readonly narrow: boolean;
  readonly expanded: ReadonlySet<string>;
  /** Load diff was pressed. */
  readonly loaded: ReadonlySet<string>;
}

/** A card's height before it was ever mounted; exact for a collapsed one. */
export function expectedCardHeight(
  file: CommitChangedFile,
  { presentation, narrow, expanded, loaded }: CardLayout,
): number {
  const header = narrow && folderOf(file.path) !== '' ? TWO_LINE_HEADER_HEIGHT : HEADER_HEIGHT;
  if (!expanded.has(file.path)) {
    return header;
  }

  switch (patchNeed(file, loaded.has(file.path))) {
    case 'none':
      return header + LINE_HEIGHT;
    case 'load-diff':
      return header + LINE_WITH_ACTION_HEIGHT;
    default:
      return header + expectedDiffHeight(file, presentation.mode, presentation.lineHeight);
  }
}

/**
 * The heights of a list's cards: a mounted card's as it is on the page, another one's as it was when
 * it was last mounted in the same layout, else the expected one. What was measured is kept in the
 * tab's geometry, so a tab shown again has its length before the scroll position is put back.
 */
export class CardHeights {
  private readonly mounted = new Map<string, Element>();

  constructor(private readonly kept: RendererGeometry['cards']) {}

  /** Follows a mounted card; the returned call stops. */
  attach(path: string, card: Element): () => void {
    this.mounted.set(path, card);

    return () => {
      if (this.mounted.get(path) === card) {
        this.mounted.delete(path);
      }
    };
  }

  elementOf(path: string): Element | null {
    return this.mounted.get(path) ?? null;
  }

  heightOf(file: CommitChangedFile, layout: CardLayout): number {
    const key = `${layout.presentation.layout}:${String(layout.expanded.has(file.path))}`;
    const card = this.mounted.get(file.path);
    if (card) {
      const { height } = card.getBoundingClientRect();
      // Zero: the card is not laid out (a hidden tab).
      if (height > 0) {
        this.kept.set(file.path, { layout: key, height });

        return height;
      }
    }

    const kept = this.kept.get(file.path);

    return kept?.layout === key ? kept.height : expectedCardHeight(file, layout);
  }
}
