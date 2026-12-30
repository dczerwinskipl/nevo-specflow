import { memo, useCallback, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import { IconButton, cn } from '@nevo/ui';
import type { ChangedFile } from '../api';
import { copyText } from '../../../../shared/clipboard/copyText';
import type { ScrollAnchoring } from '../loading/scrollAnchoring';
import { CHANGES_FILE_HEADER_TOP } from '../toolbar/toolbarFrame';
import type { FileHydration } from '../loading/useFileHydration';
import type { FileFooter } from '../viewerFrame';
import type { CardHeights } from './cardHeights';
import { FileBody, type DiffPresentation } from './FileBody';
import { FileMenuButton } from './FileMenu';
import { FileRow, type FileRowProps } from './FileRow';
import { folderOf } from './pathShortening';

/** A file header's disclosure button: Jump to file and Alt+↓/↑ focus it. */
export const CHANGES_FILE_TOGGLE_SELECTOR = '[data-changes-file-toggle]';

// Memoised: expanding or collapsing a card re-renders its header, not its actions.
const FileActions = memo(function FileActions({
  file,
  narrow,
}: {
  readonly file: ChangedFile;
  readonly narrow: boolean;
}) {
  const { t } = useTranslation();

  return (
    <span className="flex shrink-0 items-center">
      {narrow ? null : (
        <IconButton
          size="sm"
          variant="ghost"
          icon={Copy}
          aria-label={t('git.changes.copyPath')}
          title={t('git.changes.copyPath')}
          onClick={() => void copyText(file.path)}
        />
      )}
      <FileMenuButton file={file} />
    </span>
  );
});

function FileHeader({
  file,
  card,
  narrow,
  sticky,
  onToggle,
}: {
  readonly file: ChangedFile;
  readonly card: NonNullable<FileRowProps['card']>;
  readonly narrow: boolean;
  readonly sticky: boolean;
  readonly onToggle: (file: ChangedFile) => void;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 border-y border-border-subtle bg-workspace-material pr-1.5 pl-3',
        sticky && 'sticky z-[5]',
        // The whole row is the focus ring's frame (keyboard focus only), and it shows the
        // selected-row surface for a moment after a jump (Jump to file).
        'has-[[data-changes-file-toggle]:focus-visible]:outline-2 has-[[data-changes-file-toggle]:focus-visible]:-outline-offset-2 has-[[data-changes-file-toggle]:focus-visible]:outline-focus-ring',
        'transition-[background-color] duration-700 data-[jumped]:bg-surface-selected data-[jumped]:duration-0',
        narrow && folderOf(file.path) !== '' ? 'h-12' : 'h-10',
      )}
      style={sticky ? { top: CHANGES_FILE_HEADER_TOP } : undefined}
      data-changes-file-header=""
    >
      <h3 className="flex min-w-0 flex-1 self-stretch">
        <FileRow file={file} isNarrow={narrow} card={card} onOpen={onToggle} />
      </h3>
      <FileActions file={file} narrow={narrow} />
    </div>
  );
}

export interface FileSectionProps {
  readonly file: ChangedFile;
  /** Its place among the `total` cards of its group, from 1: they are not all in the page. */
  readonly position: number;
  readonly total: number;
  readonly expanded: boolean;
  /** Load diff was pressed for this file. */
  readonly loaded: boolean;
  /** The viewer is under 640 px: two-line header, ⋯ only, one line-number column. */
  readonly narrow: boolean;
  /**
   * The header sticks under the toolbar while its file is on screen: in a pane, where the viewer
   * scrolls itself. On a phone it is an ordinary row of the page; the floating navigation row is
   * the only layer over the list.
   */
  readonly stickyHeader: boolean;
  readonly hydration: FileHydration;
  readonly presentation: DiffPresentation;
  readonly onToggle: (file: ChangedFile) => void;
  readonly onLoadDiff: (file: ChangedFile) => void;
  /** See `ChangesViewerProps.fileFooter`. */
  readonly fileFooter: FileFooter | undefined;
  /** The list knows the card's height while it is mounted, and keeps what is read in place. */
  readonly heights: CardHeights;
  readonly anchoring: ScrollAnchoring;
}

/**
 * One file of the list (changes-viewer.md, "The list of file diffs"): an item named by its path, its header the
 * disclosure, its body (only while expanded) the diff or one line in its place. A collapsed card
 * renders its header alone and never mounts the renderer or reads its patch. Memoised: toggling
 * one file re-renders that section alone.
 */
export const FileSection = memo(function FileSection({
  file,
  position,
  total,
  expanded,
  loaded,
  narrow,
  stickyHeader,
  hydration,
  presentation,
  onToggle,
  onLoadDiff,
  fileFooter,
  heights,
  anchoring,
}: FileSectionProps) {
  const toggleId = useId();
  const attach = useCallback(
    (card: HTMLElement | null) => {
      if (!card) {
        return undefined;
      }

      const stops = [heights.attach(file.path, card), anchoring.watch(card)];

      return () => stops.forEach((stop) => stop());
    },
    [heights, anchoring, file.path],
  );

  return (
    <li
      ref={attach}
      aria-labelledby={toggleId}
      aria-posinset={position}
      aria-setsize={total}
      className="-mt-px min-w-0"
      data-changes-card={file.path}
    >
      <FileHeader
        file={file}
        card={{ toggleId, expanded }}
        narrow={narrow}
        sticky={stickyHeader}
        onToggle={onToggle}
      />
      {expanded ? (
        <FileBody
          file={file}
          loaded={loaded}
          narrow={narrow}
          hydration={hydration}
          presentation={presentation}
          onLoadDiff={() => onLoadDiff(file)}
          footer={fileFooter}
        />
      ) : null}
    </li>
  );
});
