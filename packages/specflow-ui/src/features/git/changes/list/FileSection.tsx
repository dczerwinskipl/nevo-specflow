import { memo, useCallback, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { Icon, IconButton, cn } from '@nevo/ui';
import { copyText } from '../../../../shared/clipboard/copyText';
import type { ScrollAnchoring } from '../loading/scrollAnchoring';
import { CHANGES_FILE_HEADER_TOP } from '../toolbar/toolbarFrame';
import type { FileHydration } from '../loading/useFileHydration';
import type { CardHeights } from './cardHeights';
import { FileBody, type DiffPresentation } from './FileBody';
import { FileMenuButton } from './FileMenu';
import { Counts, StatusLetter } from './fileParts';
import { useFittedPath } from './pathFit';
import { folderOf } from './pathShortening';

/** A file header's disclosure button: Jump to file and Alt+↓/↑ focus it. */
export const CHANGES_FILE_TOGGLE_SELECTOR = '[data-changes-file-toggle]';

// Memoised: expanding or collapsing a card re-renders its header, not its actions.
const FileActions = memo(function FileActions({
  file,
  narrow,
}: {
  readonly file: CommitChangedFile;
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
  toggleId,
  expanded,
  narrow,
  sticky,
  onToggle,
}: {
  readonly file: CommitChangedFile;
  /** The toggle's id: it names the file's section. */
  readonly toggleId: string;
  readonly expanded: boolean;
  readonly narrow: boolean;
  readonly sticky: boolean;
  readonly onToggle: () => void;
}) {
  const fitted = useFittedPath(file);
  const folder = folderOf(file.path);
  const changed = file.additions + file.deletions > 0;
  // The toggle's name is its text: the status, the whole folder (a shortened one is shown, the
  // whole one read) and the name; its counts follow in the row and `aria-expanded` its state.
  const fullFolder = folder ? <span className="sr-only">{folder}</span> : null;
  const chevron = (
    <Icon
      name="chevron-right"
      size="sm"
      aria-hidden="true"
      className={cn('shrink-0 text-content-muted transition-transform', expanded && 'rotate-90')}
    />
  );
  const twoLines = narrow && folder !== '';

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 border-y border-border-subtle bg-workspace-material pr-1.5 pl-3',
        sticky && 'sticky z-[5]',
        // The whole row is the focus ring's frame (keyboard focus only), and it shows the
        // selected-row surface for a moment after a jump (Jump to file).
        'has-[[data-changes-file-toggle]:focus-visible]:outline-2 has-[[data-changes-file-toggle]:focus-visible]:-outline-offset-2 has-[[data-changes-file-toggle]:focus-visible]:outline-focus-ring',
        'transition-[background-color] duration-700 data-[jumped]:bg-surface-selected data-[jumped]:duration-0',
        twoLines ? 'h-12' : 'h-10',
      )}
      style={sticky ? { top: CHANGES_FILE_HEADER_TOP } : undefined}
      data-changes-file-header=""
    >
      <h3 className="flex min-w-0 flex-1 self-stretch">
        <button
          type="button"
          id={toggleId}
          data-changes-file-toggle={file.path}
          aria-expanded={expanded}
          title={file.path}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-control px-1 text-left outline-none hover:bg-surface-hover"
        >
          {twoLines ? (
            <>
              {/* The chevron and the status letter, each a column of its own, on the middle of
                  both lines as the counts and ⋯ are; the folder and the name start together. */}
              {chevron}
              <span className="text-body-sm">
                <StatusLetter status={file.status} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  aria-hidden="true"
                  className="truncate font-mono text-body-sm leading-4 text-content-muted"
                  data-changes-folder=""
                >
                  {fitted.folder}
                </span>
                <span className="flex min-w-0 items-center" data-changes-path-box="">
                  {fullFolder}
                  <span
                    className="truncate text-label-md text-content-primary"
                    data-changes-name=""
                  >
                    {fitted.name}
                  </span>
                </span>
              </span>
            </>
          ) : (
            <>
              {chevron}
              <span className="text-body-sm">
                <StatusLetter status={file.status} />
              </span>
              <span
                className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden whitespace-nowrap"
                data-changes-path-box=""
              >
                {folder ? (
                  <span
                    aria-hidden="true"
                    className="shrink-0 font-mono text-body-sm text-content-muted"
                    data-changes-folder=""
                  >
                    {fitted.folder}
                  </span>
                ) : null}
                {fullFolder}
                <span className="shrink-0 text-label-md text-content-primary" data-changes-name="">
                  {fitted.name}
                </span>
              </span>
            </>
          )}
        </button>
      </h3>
      {changed ? (
        <Counts additions={file.additions} deletions={file.deletions} className="text-body-sm" />
      ) : null}
      <FileActions file={file} narrow={narrow} />
    </div>
  );
}

export interface FileSectionProps {
  readonly file: CommitChangedFile;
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
  readonly onToggle: (file: CommitChangedFile) => void;
  readonly onLoadDiff: (file: CommitChangedFile) => void;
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
        toggleId={toggleId}
        expanded={expanded}
        narrow={narrow}
        sticky={stickyHeader}
        onToggle={() => onToggle(file)}
      />
      {expanded ? (
        <FileBody
          file={file}
          loaded={loaded}
          narrow={narrow}
          hydration={hydration}
          presentation={presentation}
          onLoadDiff={() => onLoadDiff(file)}
        />
      ) : null}
    </li>
  );
});
