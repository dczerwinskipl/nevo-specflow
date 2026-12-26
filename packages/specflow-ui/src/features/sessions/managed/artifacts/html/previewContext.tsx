import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNotify } from '../../../../../shared/notifications/notifications';
import type { Revealed } from '../artifactBlock';
import { useArtifactsPanel, type ShownArtifact } from '../artifactsPanel';
import { HtmlPreviewDialog } from './HtmlPreview';

type Reveal = (shown: Pick<ShownArtifact, 'artifactId' | 'version'>) => Promise<Revealed>;

export interface ArtifactPreview {
  readonly open: (shown: ShownArtifact) => void;
  /**
   * Brings the answer that shows a version into view, also from a part of the conversation that is
   * not loaded.
   */
  readonly reveal: Reveal;
  /** The same, and says so when no answer shows it. */
  readonly showInConversation: (shown: Parameters<Reveal>[0]) => void;
}

const ArtifactPreviewContext = createContext<ArtifactPreview | undefined>(undefined);

export const useArtifactPreview = () => useContext(ArtifactPreviewContext);

/** "Show in the conversation", from the preview or from the artifact's own page: shows it, or says why not. */
export function useShowInConversation(reveal: Reveal) {
  const { t } = useTranslation();
  const notify = useNotify();

  return useCallback(
    async (shown: Parameters<Reveal>[0]) => {
      if ((await reveal(shown)) === 'missing') {
        notify(t('managedSession.artifacts.notInConversation'));
      }
    },
    [reveal, notify, t],
  );
}

/** The control that opened the preview; for an item of a menu, which is gone by then, its button. */
function openerNow(): HTMLElement | null {
  const active = document.activeElement;
  const trigger = active?.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  const opener = trigger ? document.getElementById(trigger) : active;

  return opener instanceof HTMLElement ? opener : null;
}

interface Opened {
  readonly shown: ShownArtifact;
  /** The version it was opened at. */
  readonly from: number;
}

/** Around the whole workspace of a Session: the conversation and the panel open the same preview. */
export function ArtifactPreviewProvider({
  reveal,
  children,
}: {
  reveal: ArtifactPreview['reveal'];
  children: ReactNode;
}) {
  const showInConversation = useShowInConversation(reveal);
  const panel = useArtifactsPanel();
  const [opened, setOpened] = useState<Opened>();
  const opener = useRef<HTMLElement>(null);
  const open = useCallback((shown: ShownArtifact) => {
    opener.current = openerNow();
    setOpened({ shown, from: shown.version });
  }, []);
  const value = useMemo(
    () => ({
      open,
      reveal,
      showInConversation: (shown: Parameters<Reveal>[0]) => void showInConversation(shown),
    }),
    [open, reveal, showInConversation],
  );

  // The panel over the application holds the focus until it is gone.
  const closeAnd = async (then: () => Promise<unknown>) => {
    setOpened(undefined);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await then();
  };

  // Closed at another version, it leaves the place it was opened from at that version.
  const close = ({ shown, from }: Opened) => {
    if (shown.version === from) {
      setOpened(undefined);
    } else if (opener.current?.closest('[data-artifact-block]')) {
      void closeAnd(() => reveal(shown));
    } else {
      setOpened(undefined);
      panel?.show(shown);
    }
  };

  return (
    <ArtifactPreviewContext.Provider value={value}>
      {children}
      {opened && (
        <HtmlPreviewDialog
          shown={opened.shown}
          onVersion={(version) => setOpened({ ...opened, shown: { ...opened.shown, version } })}
          onShowInConversation={() => void closeAnd(() => showInConversation(opened.shown))}
          onClose={() => close(opened)}
          // The conversation goes to its end, where the message is.
          onAnswered={() => setOpened(undefined)}
          onClosed={() => {
            // An answer brought into view has it already.
            if (document.activeElement === document.body) {
              opener.current?.focus({ preventScroll: true });
            }
          }}
        />
      )}
    </ArtifactPreviewContext.Provider>
  );
}
