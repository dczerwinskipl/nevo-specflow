import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@nevo/ui';
import { DisclosureToggle } from '../../../../../shared/actions/TextAction';
import { useConversationPlace } from '../../conversation/conversationPlace';
import type { ShownArtifact } from '../artifactsPanel';
import { ArtifactFrame, FrameProblemNote, type FrameProblem } from './ArtifactFrame';

/**
 * A proposal up to one window tall is shown whole, and the conversation scrolls through it. A taller
 * one is cut to this share of the window, so what shows stays usable, and opens in place.
 */
const CUT_SHARE = 0.72;

/** Whether the element has come near what the conversation shows; from then on it stays so. */
function useNear(node: HTMLElement | null, scroller: HTMLElement | null) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!node || near) {
      return undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNear(true);
        }
      },
      { root: scroller, rootMargin: '100% 0px' },
    );
    observer.observe(node);

    return () => observer.disconnect();
  }, [node, scroller, near]);

  return near;
}

/** An HTML version as a part of the answer: as wide as the text and as tall as its content. */
export function InlineHtml({
  shown,
  onSettled,
  children,
}: {
  shown: ShownArtifact;
  /** The proposal has its height, or the line in place of it. */
  onSettled: () => void;
  /** The row under it, with the control that opens a cut proposal. */
  children: (toggle: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const place = useConversationPlace();
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const near = useNear(node, place?.scroller ?? null);
  const [height, setHeight] = useState<number>();
  // Decided once, by the first height: what the person opens inside never makes the frame shrink.
  const [cut, setCut] = useState<number>();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<FrameProblem>();
  const first = useRef(true);

  const change = (apply: () => void, still: HTMLElement) =>
    place ? place.resizeAround(apply, still) : apply();
  const resize = (next: number) => {
    if (first.current) {
      first.current = false;
      setCut(next > window.innerHeight ? Math.round(window.innerHeight * CUT_SHARE) : undefined);
      setHeight(next);
      onSettled();
    } else if (node?.contains(document.activeElement)) {
      // What the person does inside keeps its place too.
      change(() => setHeight(next), node);
    } else {
      setHeight(next);
    }
  };

  const clipped = cut !== undefined && !open;
  const write = place?.write;
  const named = {
    title: shown.title,
    version: shown.version,
    detail: problem?.detail.replace(/\s+/g, ' ').trim() ?? '',
  };

  return (
    <>
      {/* The frame keeps 4 px for focus rings; without them the content starts on the text's edge. */}
      <div
        ref={setNode}
        className="-mx-1 -my-1 min-h-px"
        data-artifact-clipped={clipped || undefined}
      >
        {near && (
          <ArtifactFrame
            shown={shown}
            view="inline"
            theme={resolvedTheme}
            onSize={(size) => resize(size.height)}
            onProblem={setProblem}
            onStopped={onSettled}
            boxStyle={{
              height: clipped ? Math.min(cut, height ?? 0) : height,
              ...(clipped
                ? { maskImage: 'linear-gradient(to bottom, #000 calc(100% - 5rem), transparent)' }
                : {}),
            }}
            style={{ height }}
          />
        )}
      </div>
      {problem && (
        <FrameProblemNote
          problem={problem}
          className="mt-3"
          onTellAgent={
            write &&
            (() => write(t(`managedSession.artifacts.frame.${problem.reason}Message`, named)))
          }
        />
      )}
      {children(
        cut !== undefined && (
          <DisclosureToggle
            className="ml-auto shrink-0"
            expanded={open}
            onClick={(event) =>
              // Opening grows downwards from the top being read; closing keeps the pressed control.
              change(() => setOpen(!open), open ? event.currentTarget : node!)
            }
          >
            {t(`managedSession.artifacts.${open ? 'collapse' : 'showWhole'}`)}
          </DisclosureToggle>
        ),
      )}
    </>
  );
}
