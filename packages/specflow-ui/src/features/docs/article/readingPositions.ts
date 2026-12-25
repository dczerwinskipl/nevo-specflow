import { useMemo } from 'react';
import { createEntryMemory } from '../../../shared/state/entryMemory';
import type { ArticleScrollMemory } from './DocsArticleView';

/**
 * The reading position of every article shown in this tab: Back and Forward remount an article
 * (another route on split layouts, another stack screen on Narrow), and it returns where it was
 * read. A new push is a new entry and starts at its section or the top.
 */
const readingPositions = createEntryMemory<number>();

/** The reading position of the article shown for one history entry. */
export function useReadingPosition(entry: string): ArticleScrollMemory {
  return useMemo(
    () => ({
      get: () => readingPositions.get(entry),
      set: (top: number) => readingPositions.set(entry, top),
    }),
    [entry],
  );
}
