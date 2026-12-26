import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@nevo/ui';
import { DisclosureToggle, TextAction } from '../../../../../shared/actions/TextAction';
import {
  AgentHtmlFrame,
  FrameProblemNote,
  type FrameProblem,
} from '../../../../../shared/agent-html/AgentHtmlFrame';
import { useConversationPlace } from '../../conversation/conversationPlace';
import { AnswerControl } from '../answer/AnswerControl';
import type { ShownArtifact } from '../artifactsPanel';
import { useAgentHtml } from './useAgentHtml';

/**
 * A proposal clearly taller than the window is cut to a share of it, until the person opens it or acts
 * in it: what they start above may go on below the cut. Any other one is shown whole, and the
 * conversation scrolls through it.
 */
const TALL_SHARE = 1.25;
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

/**
 * Calls back when the person takes the focus into the frame. This window sees only that it lost the
 * focus, and nothing at all when the focus goes from one frame to another, so it looks again while a
 * frame has it.
 */
function useFrameEntered(node: HTMLElement | null, entered: () => void) {
  const enter = useEffectEvent(entered);
  useEffect(() => {
    if (!node) {
      return undefined;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let inside = false;
    const look = () => {
      const focused = document.activeElement;
      const now = node.contains(focused);
      if (now && !inside) {
        enter();
      }

      inside = now;
      timer = focused instanceof HTMLIFrameElement ? setTimeout(look, 250) : undefined;
    };

    // Firefox names the frame as the active element only after the event.
    const left = () => {
      clearTimeout(timer);
      inside = false;
      timer = setTimeout(look);
    };

    window.addEventListener('blur', left);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('blur', left);
    };
  }, [node]);
}

/** Whether a part of the element shows below the header of the conversation. */
function inSight(node: HTMLElement, scroller: HTMLElement) {
  const box = node.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const header = parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;

  return box.bottom > view.top + header && box.top < view.bottom;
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
  const html = useAgentHtml(shown);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const near = useNear(node, place?.scroller ?? null);
  const [height, setHeight] = useState<number>();
  // Of the window at the first height: a phone changes it whenever its address bar hides.
  const [windowHeight, setWindowHeight] = useState(0);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<FrameProblem>();
  const [answer, setAnswer] = useState<string>();

  const change = (apply: () => void, still: Element) =>
    place ? place.resizeAround(apply, still) : apply();
  // What the person does inside keeps its place too. Once they read on, the text does.
  const follow = (apply: () => void) => {
    if (
      height !== undefined &&
      node?.contains(document.activeElement) &&
      (!place?.scroller || inSight(node, place.scroller))
    ) {
      change(apply, node);
    } else {
      apply();
    }
  };

  const resize = (next: number) => {
    follow(() => setHeight(next));

    if (height === undefined) {
      setWindowHeight(window.innerHeight);
      onSettled();
    }
  };

  // Nothing of the content is left, so nothing is said about it; another start begins anew.
  const stop = () => {
    setHeight(undefined);
    setOpen(false);
    setProblem(undefined);
    onSettled();
  };

  const tall = height !== undefined && height > windowHeight * TALL_SHARE;
  const clipped = tall && !open;
  useFrameEntered(node, () => {
    if (clipped && node) {
      change(() => setOpen(true), node);
    } else {
      setOpen(true);
    }
  });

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
          <AgentHtmlFrame
            shown={html}
            view="inline"
            theme={resolvedTheme}
            onSize={(size) => resize(size.height)}
            onProblem={setProblem}
            onAnswer={(text) =>
              text === undefined ? setAnswer(text) : follow(() => setAnswer(text))
            }
            onStopped={stop}
            boxStyle={{
              height: clipped ? Math.round(windowHeight * CUT_SHARE) : height,
              ...(clipped
                ? { maskImage: 'linear-gradient(to bottom, #000 calc(100% - 5rem), transparent)' }
                : {}),
            }}
            style={{ height }}
          />
        )}
      </div>
      {problem && (
        <FrameProblemNote problem={problem} className="mt-3">
          {write && (
            <TextAction
              className="text-body-sm"
              // Prepares a message; the person sends it.
              onClick={() =>
                write(t(`managedSession.artifacts.frame.${problem.reason}Message`, named))
              }
            >
              {t('managedSession.artifacts.frame.tellAgent')}
            </TextAction>
          )}
        </FrameProblemNote>
      )}
      <AnswerControl shown={shown} text={height === undefined ? undefined : answer} />
      {children(
        tall && (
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
