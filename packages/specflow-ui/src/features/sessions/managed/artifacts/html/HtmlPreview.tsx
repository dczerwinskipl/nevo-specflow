import { useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  SegmentedControl,
  Typography,
  cn,
  useTheme,
} from '@nevo/ui';
import type { ArtifactFrameTheme } from '@nevo/specflow-contracts/sessions';
import { productIcons } from '../../../../../shared/product-icons';
import type { ShownArtifact } from '../artifactsPanel';
import { VersionLine, menuOverArtifactClassName } from '../VersionLine';
import { HtmlStage } from './HtmlStage';
import { useHtmlActions } from './htmlActions';

type Width = 'phone' | 'desktop';

/** Whether the window is at least this wide, followed as it changes. */
function useWindowAtLeast(width: number) {
  const query = `(min-width: ${width}px)`;

  return useSyncExternalStore(
    (changed) => {
      const list = matchMedia(query);
      list.addEventListener('change', changed);

      return () => list.removeEventListener('change', changed);
    },
    () => matchMedia(query).matches,
  );
}

export interface HtmlPreviewProps {
  shown: ShownArtifact;
  onVersion: (version: number) => void;
  onShowInConversation: () => void;
}

/** The header and the stage of a preview, the same over the application and as a page. */
function PreviewBody({
  shown,
  onVersion,
  onShowInConversation,
  onClose,
  onAnswered,
}: HtmlPreviewProps & { onClose?: () => void; onAnswered?: () => void }) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const phone = !useWindowAtLeast(640);
  const roomy = useWindowAtLeast(1100);
  const [chosenWidth, setWidth] = useState<Width>();
  const [chosenTheme, setTheme] = useState<ArtifactFrameTheme>();
  const actions = useHtmlActions(shown);
  const width = chosenWidth ?? (phone ? 'phone' : 'desktop');
  const theme = chosenTheme ?? resolvedTheme;
  const text = (
    key:
      | 'width'
      | 'desktop'
      | 'phone'
      | 'theme'
      | 'light'
      | 'dark'
      | 'moreActions'
      | 'closePreview'
      | 'showInConversation',
  ) => t(`managedSession.artifacts.${key}`);
  const widths = [
    ['desktop', text('desktop')],
    ['phone', text('phone')],
  ] as const;
  const themes = [
    ['light', text('light')],
    ['dark', text('dark')],
  ] as const;

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-divider bg-surface pl-4 pr-2 sm:gap-3 sm:pl-5 sm:pr-3">
        <div className={cn('min-w-0 flex-1', roomy ? 'flex items-center gap-3' : 'grid')}>
          {onClose ? (
            <DialogTitle className="truncate" title={shown.title}>
              {shown.title}
            </DialogTitle>
          ) : (
            <Typography as="h1" variant="title-md" className="truncate" title={shown.title}>
              {shown.title}
            </Typography>
          )}
          <VersionLine shown={shown} onVersion={onVersion} />
        </div>
        {roomy && (
          <>
            <SegmentedControl
              aria-label={text('width')}
              value={width}
              onValueChange={(next) => setWidth(next as Width)}
            >
              {widths.map(([value, label]) => (
                <SegmentedControl.Item key={value} value={value}>
                  {label}
                </SegmentedControl.Item>
              ))}
            </SegmentedControl>
            <SegmentedControl
              aria-label={text('theme')}
              value={theme}
              onValueChange={(next) => setTheme(next as ArtifactFrameTheme)}
            >
              {themes.map(([value, label]) => (
                <SegmentedControl.Item key={value} value={value}>
                  {label}
                </SegmentedControl.Item>
              ))}
            </SegmentedControl>
          </>
        )}
        <div className="flex shrink-0 items-center gap-1 pointer-coarse:gap-0">
          <Menu>
            <MenuTrigger asChild>
              <IconButton
                aria-label={text('moreActions')}
                className="pointer-coarse:size-11"
                icon="ellipsis"
                size="sm"
              />
            </MenuTrigger>
            <MenuContent
              align="end"
              aria-label={text('moreActions')}
              className={menuOverArtifactClassName}
            >
              {!roomy && (
                <>
                  <MenuLabel>{text('width')}</MenuLabel>
                  <MenuRadioGroup value={width} onValueChange={(next) => setWidth(next as Width)}>
                    {widths.map(([value, label]) => (
                      <MenuRadioItem key={value} value={value}>
                        {label}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                  <MenuLabel>{text('theme')}</MenuLabel>
                  <MenuRadioGroup
                    value={theme}
                    onValueChange={(next) => setTheme(next as ArtifactFrameTheme)}
                  >
                    {themes.map(([value, label]) => (
                      <MenuRadioItem key={value} value={value}>
                        {label}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                  <MenuSeparator />
                </>
              )}
              <MenuItem leadingIcon={productIcons.session.item} onSelect={onShowInConversation}>
                {text('showInConversation')}
              </MenuItem>
              {actions
                // The page is that window.
                .filter(({ id }) => onClose !== undefined || id !== 'window')
                .map(({ id, label, icon, run }) => (
                  <MenuItem key={id} leadingIcon={icon} onSelect={run}>
                    {label}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
          {onClose && (
            <IconButton
              aria-label={text('closePreview')}
              className="pointer-coarse:size-11"
              icon="close"
              size="sm"
              onClick={onClose}
            />
          )}
        </div>
      </header>
      <HtmlStage
        // Another version starts anew.
        key={shown.version}
        shown={shown}
        theme={theme}
        width={width === 'phone' ? (phone ? 'free' : 'phone') : phone ? 'desktop' : 'free'}
        onAnswered={onAnswered}
        {...(onClose ? { onEscape: onClose } : {})}
      />
    </>
  );
}

/** The full preview: a panel over the application, and all of a phone's screen. */
export function HtmlPreviewDialog({
  onClose,
  onClosed,
  ...preview
}: HtmlPreviewProps & {
  onClose: () => void;
  /** The person sent what they chose in the content. */
  onAnswered: () => void;
  /** The panel is gone: the focus goes back. */
  onClosed: () => void;
}) {
  const content = useRef<HTMLDivElement>(null);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={content}
        aria-describedby={undefined}
        showClose={false}
        data-artifact-preview=""
        className="h-dvh max-h-none w-screen gap-0 rounded-none border-0 p-0 sm:h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:rounded-surface sm:border"
        // The focus starts on the panel: no tooltip or ring on a control nobody asked for.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <PreviewBody {...preview} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/** The same preview as the page at the artifact's own address. */
export function HtmlPreviewPage(preview: HtmlPreviewProps) {
  return (
    <main className="flex h-dvh flex-col bg-surface">
      <PreviewBody {...preview} />
    </main>
  );
}
