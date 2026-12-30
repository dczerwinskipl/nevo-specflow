import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangedFile } from '../api';
import { useListWindow } from '../../../../shared/windowed-list';
import type { ScrollAnchoring } from '../loading/scrollAnchoring';
import type { FileHydration } from '../loading/useFileHydration';
import type { FileFooter, ScrollFrame } from '../viewerFrame';
import type { CardHeights, CardLayout } from './cardHeights';
import { onOwnMove, revealCard, scrollToCard } from './cardNavigation';
import { FileSection } from './FileSection';

/** A card shares its top hairline with the card above it (`-mt-px`). */
const SHARED_BORDER = 1;

/** A card to bring under the toolbar; a new object each time, also for the same file. */
export interface CardTarget {
  readonly path: string;
  readonly isFocused: boolean;
}

/**
 * The cards of one group of the list (its files, or its SpecFlow records), of which only those
 * near the viewport are mounted (`useListWindow`): a commit of thousands of files costs what one
 * of a few dozen does. `target` is mounted wherever it is, brought under the toolbar and, where it says so, focused.
 */
export function CardList({
  files,
  label,
  layout,
  stickyHeader,
  frame,
  hydration,
  anchoring,
  heights,
  target,
  onRevealed,
  onToggle,
  onLoadDiff,
  fileFooter,
}: {
  readonly files: readonly ChangedFile[];
  readonly label: string;
  /** Keep the object while nothing in it changes: it decides the heights. */
  readonly layout: CardLayout;
  readonly stickyHeader: boolean;
  readonly frame: ScrollFrame;
  readonly hydration: FileHydration;
  readonly anchoring: ScrollAnchoring;
  readonly heights: CardHeights;
  readonly target: CardTarget | null;
  readonly onRevealed: () => void;
  readonly onToggle: (file: ChangedFile) => void;
  readonly onLoadDiff: (file: ChangedFile) => void;
  readonly fileFooter: FileFooter | undefined;
}) {
  const [list, setList] = useState<HTMLUListElement | null>(null);
  const heightOf = useCallback(
    (index: number) => {
      const file = files[index];

      return file ? heights.heightOf(file, layout) - SHARED_BORDER : 0;
    },
    [files, heights, layout],
  );
  const keys = useMemo(() => files.map((file) => file.path), [files]);
  const elementOf = useCallback(
    (index: number) => heights.elementOf(files[index]?.path ?? ''),
    [files, heights],
  );
  const targetIndex = useMemo(
    () => (target ? files.findIndex((file) => file.path === target.path) : -1),
    [files, target],
  );

  // Before the window's own effects: it reads the scroll position the anchoring leaves.
  useLayoutEffect(() => anchoring.settle());

  const { parts, follow, remeasure } = useListWindow({
    count: files.length,
    heightOf,
    scroller: frame.scroller,
    list,
    elementOf,
    target: targetIndex,
    keys,
    beforeMove: anchoring.record,
  });
  // A card near the end that could not come up to the toolbar: the diffs around it are still being
  // read, and with each the list gets longer. Until the reader moves, it comes up as far as it can, so
  // what stands under it is not left below the screen.
  const rising = useRef<{ readonly path: string; readonly stop: () => void } | undefined>(
    undefined,
  );
  const rest = useCallback(() => {
    rising.current?.stop();
    rising.current = undefined;
  }, []);
  const rise = useEffectEvent(() => {
    if (rising.current && scrollToCard(frame, rising.current.path)) {
      rest();
    }
  });
  useLayoutEffect(
    () =>
      anchoring.followResizes(() => {
        rise();
        remeasure();
      }),
    [anchoring, remeasure],
  );
  useLayoutEffect(() => rest, [rest]);

  const reveal = useEffectEvent(({ path, isFocused }: CardTarget) => {
    const isInPlace = revealCard(frame, path, isFocused);
    if (!isInPlace && frame.scroller) {
      rising.current = { path, stop: onOwnMove(frame.scroller, rest) };
    }

    anchoring.record();
    follow();
    onRevealed();
  });
  const found = targetIndex >= 0;
  useLayoutEffect(() => {
    if (target) {
      rest();
    }

    if (!target || !found) {
      return undefined;
    }

    // The next frame: a picker that closes with the choice has given the focus back by then.
    const next = requestAnimationFrame(() => reveal(target));

    return () => cancelAnimationFrame(next);
  }, [target, found, rest]);

  return (
    <ul ref={setList} aria-label={label}>
      {parts.map((part) => {
        if (part.kind === 'gap') {
          return (
            <li
              key={`gap:${String(part.from)}`}
              aria-hidden="true"
              className="-mt-px"
              style={{ height: part.height + SHARED_BORDER }}
              data-changes-gap=""
            />
          );
        }

        const file = files[part.index];

        return file ? (
          <FileSection
            key={file.path}
            file={file}
            position={part.index + 1}
            total={files.length}
            expanded={layout.expanded.has(file.path)}
            loaded={layout.loaded.has(file.path)}
            narrow={layout.narrow}
            stickyHeader={stickyHeader}
            hydration={hydration}
            presentation={layout.presentation}
            onToggle={onToggle}
            onLoadDiff={onLoadDiff}
            fileFooter={fileFooter}
            heights={heights}
            anchoring={anchoring}
          />
        ) : null;
      })}
    </ul>
  );
}
