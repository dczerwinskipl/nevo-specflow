import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import {
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuNote,
  MenuSeparator,
  MenuTrigger,
} from '@nevo/ui';
import { copyText } from '../../../../shared/clipboard/copyText';
import { nameOf } from './pathShortening';

interface Active {
  readonly file: CommitChangedFile;
  readonly button: HTMLButtonElement;
  /** The pressed button's box in the list's coordinates: the menu's anchor sits on it. */
  readonly box: { readonly top: number; readonly left: number; width: number; height: number };
}

type OpenFileMenu = (file: CommitChangedFile, button: HTMLButtonElement) => void;

const FileMenuContext = createContext<OpenFileMenu | null>(null);

/**
 * ONE file menu for the whole list (`OverflowMenu`'s look: it expands over the pressed ⋯). Each
 * header's ⋯ is a plain button that opens it for its file: a mounted menu listens on the document
 * for every key, which thousands of headers cannot afford, and a plain button opens on the same
 * press with mouse, touch and keyboard alike. On close, focus returns to the pressed ⋯.
 */
export function FileMenuProvider({
  list,
  onOpenCurrentVersion,
  children,
}: {
  /** The list's element (positioned): the anchor is placed in it, so it scrolls with the ⋯. */
  readonly list: HTMLElement | null;
  readonly onOpenCurrentVersion?: ((path: string) => void) | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const pathNoteId = useId();
  const [active, setActive] = useState<Active | null>(null);
  const [open, setOpen] = useState(false);
  const pressed = useRef<HTMLButtonElement | null>(null);

  const openFor = useCallback<OpenFileMenu>(
    (file, button) => {
      if (!list) {
        return;
      }

      const own = list.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      pressed.current?.setAttribute('aria-expanded', 'false');
      pressed.current = button;
      button.setAttribute('aria-expanded', 'true');
      setActive({
        file,
        button,
        box: {
          top: rect.top - own.top,
          left: rect.left - own.left,
          width: rect.width,
          height: rect.height,
        },
      });
      setOpen(true);
    },
    [list],
  );

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      pressed.current?.setAttribute('aria-expanded', 'false');
    }
  };

  const file = active?.file;
  const copyPath = () => {
    if (file) {
      void copyText(file.path);
    }
  };

  return (
    <FileMenuContext.Provider value={openFor}>
      {children}
      {active && file ? (
        <Menu open={open} onOpenChange={onOpenChange}>
          <MenuTrigger asChild>
            {/* The anchor: an inert box over the pressed ⋯, which keeps the button's name. */}
            <span
              aria-hidden="true"
              tabIndex={-1}
              className="pointer-events-none absolute"
              style={active.box}
            />
          </MenuTrigger>
          <MenuContent
            align="end"
            aria-label={t('git.changes.fileActions')}
            className="overflow-menu-content w-auto max-h-[var(--radix-dropdown-menu-content-available-height)]"
            sideOffset={-active.box.height}
            style={
              {
                '--overflow-menu-anchor-width': `${String(active.box.width)}px`,
                '--overflow-menu-anchor-height': `${String(active.box.height)}px`,
              } as CSSProperties
            }
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              active.button.focus();
            }}
          >
            <MenuLabel title={nameOf(file.path)} data-overflow-menu-label>
              {nameOf(file.path)}
            </MenuLabel>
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
          </MenuContent>
        </Menu>
      ) : null}
    </FileMenuContext.Provider>
  );
}

/** A header's ⋯: opens the list's file menu for its file on press, Enter, Space or ↓. */
export function FileMenuButton({ file }: { readonly file: CommitChangedFile }) {
  const { t } = useTranslation();
  const openMenu = useContext(FileMenuContext);
  const handlers = useMemo(
    () => ({
      // As a menu trigger does: on the press itself, keeping focus where it was until the menu
      // takes it (no focus change between pointerdown and click).
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.button === 0 && !event.ctrlKey && openMenu) {
          event.preventDefault();
          openMenu(file, event.currentTarget);
        }
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if ((event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') && openMenu) {
          event.preventDefault();
          openMenu(file, event.currentTarget);
        }
      },
    }),
    [file, openMenu],
  );

  return (
    <IconButton
      size="sm"
      variant="ghost"
      icon="ellipsis"
      aria-label={t('git.changes.fileActions')}
      aria-haspopup="menu"
      aria-expanded={false}
      title={t('git.changes.fileActions')}
      {...handlers}
    />
  );
}
