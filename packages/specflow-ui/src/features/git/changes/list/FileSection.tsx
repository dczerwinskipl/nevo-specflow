import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { Icon, IconButton, MenuItem, MenuNote, MenuSeparator, OverflowMenu, cn } from '@nevo/ui';
import { copyText } from '../../../../shared/clipboard/copyText';
import { expectedDiffHeight } from '../loading/skeleton';
import type { FileHydration } from '../loading/useFileHydration';
import { BodyPlaceholder, FileBody, type DiffPresentation } from './FileBody';
import { Counts, StatusLetter } from './fileParts';
import { useFittedPath } from './pathFit';
import { folderOf, nameOf } from './pathShortening';

/** The sticky toolbar's height: a sticky file header sits right under it. */
export const CHANGES_TOOLBAR_HEIGHT = 44;

/** A file header's height: one line, or two under 640 px. */
const HEADER_HEIGHT = 40;
const TWO_LINE_HEADER_HEIGHT = 48;

/** A file header's disclosure button: Jump to file and Alt+↓/↑ focus it. */
export const CHANGES_FILE_TOGGLE_SELECTOR = '[data-changes-file-toggle]';

// Memoised: expanding or collapsing a card re-renders its header, not its menu.
const FileActions = memo(function FileActions({
  file,
  narrow,
  onOpenCurrentVersion,
}: {
  readonly file: CommitChangedFile;
  readonly narrow: boolean;
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const pathNoteId = useId();
  const copyPath = () => void copyText(file.path);
  // The menu mounts on the first sign of use (pointer over, focus, press): a mounted menu listens
  // on the document for every key, which thousands of headers cannot afford.
  const [armed, setArmed] = useState<'no' | 'yes' | 'focus' | 'open'>('no');
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (armed === 'focus' || armed === 'open') {
      trigger.current?.focus();
      if (armed === 'open') {
        trigger.current?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        );
      }

      setArmed('yes');
    }
  }, [armed]);

  return (
    <span className="flex shrink-0 items-center">
      {narrow ? null : (
        <IconButton
          size="sm"
          variant="ghost"
          icon={Copy}
          aria-label={t('git.changes.copyPath')}
          title={t('git.changes.copyPath')}
          onClick={copyPath}
        />
      )}
      {armed === 'no' ? (
        <IconButton
          size="sm"
          variant="ghost"
          icon="ellipsis"
          aria-label={t('git.changes.fileActions')}
          aria-haspopup="menu"
          title={t('git.changes.fileActions')}
          onPointerEnter={() => setArmed('yes')}
          onFocus={() => setArmed('focus')}
          onClick={() => setArmed('open')}
        />
      ) : (
        <OverflowMenu
          ref={trigger}
          size="sm"
          label={nameOf(file.path)}
          triggerLabel={t('git.changes.fileActions')}
          title={t('git.changes.fileActions')}
        >
          <MenuNote id={pathNoteId} className="font-mono text-body-sm [overflow-wrap:anywhere]">
            {file.path}
          </MenuNote>
          <MenuSeparator />
          <MenuItem leadingIcon={Copy} onSelect={copyPath}>
            {t('git.changes.copyPath')}
          </MenuItem>
          {onOpenCurrentVersion && file.status !== 'D' ? (
            <MenuItem leadingIcon="open-full" onSelect={() => onOpenCurrentVersion(file.path)}>
              {t('git.changes.openCurrentVersion')}
            </MenuItem>
          ) : null}
        </OverflowMenu>
      )}
    </span>
  );
});

function FileHeader({
  file,
  toggleId,
  expanded,
  narrow,
  onToggle,
  onOpenCurrentVersion,
}: {
  readonly file: CommitChangedFile;
  /** The toggle's id: it names the file's section. */
  readonly toggleId: string;
  readonly expanded: boolean;
  readonly narrow: boolean;
  readonly onToggle: () => void;
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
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
        'sticky z-[5] flex min-w-0 items-center gap-2 border-y border-border-subtle bg-workspace-material pr-1.5 pl-2',
        // The whole row is the focus ring's frame (keyboard focus only), and it shows the
        // selected-row surface for a moment after a jump (Jump to file).
        'has-[[data-changes-file-toggle]:focus-visible]:outline-2 has-[[data-changes-file-toggle]:focus-visible]:-outline-offset-2 has-[[data-changes-file-toggle]:focus-visible]:outline-focus-ring',
        'transition-[background-color] duration-700 data-[jumped]:bg-surface-selected data-[jumped]:duration-0',
        twoLines ? 'h-12' : 'h-10',
      )}
      style={{ top: CHANGES_TOOLBAR_HEIGHT }}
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
            <span className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2">
              <span />
              <span
                aria-hidden="true"
                className="truncate font-mono text-body-sm leading-4 text-content-muted"
                data-changes-folder=""
              >
                {fitted.folder}
              </span>
              <span className="flex items-center gap-2 text-body-sm">
                {chevron}
                <StatusLetter status={file.status} />
              </span>
              <span className="flex min-w-0 items-center" data-changes-path-box="">
                {fullFolder}
                <span className="truncate text-label-md text-content-primary" data-changes-name="">
                  {fitted.name}
                </span>
              </span>
            </span>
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
      <FileActions file={file} narrow={narrow} onOpenCurrentVersion={onOpenCurrentVersion} />
    </div>
  );
}

export interface FileSectionProps {
  readonly file: CommitChangedFile;
  readonly expanded: boolean;
  /** Load diff was pressed for this file. */
  readonly loaded: boolean;
  /** The viewer is under 640 px: two-line header, ⋯ only, one line-number column. */
  readonly narrow: boolean;
  readonly hydration: FileHydration;
  readonly presentation: DiffPresentation;
  readonly onToggle: (file: CommitChangedFile) => void;
  readonly onLoadDiff: (file: CommitChangedFile) => void;
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
  /**
   * An expanded card may mount its diff body (the list releases many expanded bodies a few at a
   * time); until then it holds the body's expected height.
   */
  readonly bodyReady?: boolean;
  /** The list's scroll anchoring watches the card (its ref). */
  readonly watch?: ((card: Element) => () => void) | undefined;
}

/**
 * One file of the list (changes-viewer.md, "The list of file diffs"): a section named by its path, its sticky header the
 * disclosure, its body (only while expanded) the diff or one line in its place. A collapsed card
 * renders its header alone and never mounts the renderer or reads its patch. Memoised: toggling
 * one file re-renders that section alone.
 */
export const FileSection = memo(function FileSection({
  file,
  expanded,
  loaded,
  narrow,
  hydration,
  presentation,
  onToggle,
  onLoadDiff,
  onOpenCurrentVersion,
  bodyReady = true,
  watch,
}: FileSectionProps) {
  const toggleId = useId();
  const watched = useCallback(
    (card: HTMLElement | null) => (card && watch ? watch(card) : undefined),
    [watch],
  );

  return (
    <section
      ref={watched}
      aria-labelledby={toggleId}
      // Off screen the browser skips the card's layout and paint at its last size; before it was
      // ever rendered, at its header's height and its diff's expected height.
      className="-mt-px min-w-0 [content-visibility:auto]"
      style={{
        containIntrinsicBlockSize: `auto ${String(
          (narrow ? TWO_LINE_HEADER_HEIGHT : HEADER_HEIGHT) +
            (expanded ? expectedDiffHeight(file, presentation.mode, presentation.lineHeight) : 0),
        )}px`,
      }}
      data-changes-card={file.path}
    >
      <FileHeader
        file={file}
        toggleId={toggleId}
        expanded={expanded}
        narrow={narrow}
        onToggle={() => onToggle(file)}
        onOpenCurrentVersion={onOpenCurrentVersion}
      />
      {expanded && !bodyReady ? <BodyPlaceholder file={file} presentation={presentation} /> : null}
      {expanded && bodyReady ? (
        <FileBody
          file={file}
          loaded={loaded}
          narrow={narrow}
          hydration={hydration}
          presentation={presentation}
          onLoadDiff={() => onLoadDiff(file)}
        />
      ) : null}
    </section>
  );
});
