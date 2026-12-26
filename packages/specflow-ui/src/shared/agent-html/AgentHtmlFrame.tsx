import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { InlineNote, cn, useTheme } from '@nevo/ui';
import {
  ARTIFACT_FRAME_SANDBOX,
  artifactFrameName,
  parseArtifactFrameMessage,
  type ArtifactFrameMessage,
  type ArtifactFrameTheme,
  type ArtifactFrameThemeMessage,
  type ArtifactFrameView,
} from '@nevo/specflow-contracts/sessions';
import { TextAction } from '../actions/TextAction';
import { ReadFailed } from '../unreadable/ReadFailed';
import { AgentHtmlLoading } from './AgentHtmlLoading';
import { frozeThePage, watchStart } from './frozenFrames';

/** HTML an agent wrote, wherever it is stored. */
export interface AgentHtml {
  /** Answers it as the document of an isolated frame. */
  readonly src: string;
  /** Names this content among all others: one that froze the page is remembered by it. */
  readonly address: string;
  readonly title: string;
}

export type FrameSize = Pick<Extract<ArtifactFrameMessage, { type: 'size' }>, 'height' | 'width'>;
/** The first problem of the content: a claim of untrusted text, so it is only ever shown. */
export type FrameProblem = Omit<Extract<ArtifactFrameMessage, { type: 'error' }>, 'type'>;

/**
 * Loaded and in view, but silent: an expired sign-in, an error of the server, a page that never
 * settles. Out of view it may well be silent: Chromium lays out nothing there.
 */
const SILENT_MS = 2_000;
/** Not even loaded: the server does not answer, or the content loops in a process of its own. */
const UNANSWERED_MS = 20_000;
/** A page as tall as its window needs a window before it can report a height. */
const FIRST_HEIGHT = 600;

interface FrameProps {
  shown: AgentHtml;
  view: ArtifactFrameView;
  theme: ArtifactFrameTheme;
  onSize?: ((size: FrameSize) => void) | undefined;
  onProblem?: ((problem: FrameProblem) => void) | undefined;
  /** What the person chose in the content, `''` for nothing; `undefined` once the content is gone. */
  onAnswer?: ((text: string | undefined) => void) | undefined;
  /** Escape the content did not use, pressed while it had the focus. */
  onEscape?: (() => void) | undefined;
  /** The sides of the line in place of the content, where the frame has a whole place to fill. */
  gutterClassName?: string | undefined;
  /** The box that holds the frame, and may show only a part of it. */
  boxClassName?: string | undefined;
  boxStyle?: CSSProperties | undefined;
  style?: CSSProperties | undefined;
}

/** One start of the content; another one is another element. */
function StartedFrame({
  shown,
  view,
  theme,
  onSize,
  onProblem,
  onAnswer,
  onEscape,
  boxClassName,
  boxStyle,
  style,
  waiting,
  onShown,
  onFailed,
}: FrameProps & {
  /** The content has not reported itself yet. */
  waiting: boolean;
  onShown: () => void;
  onFailed: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  // The content reads it before its first paint; what changes later is a message.
  const [name] = useState(() => artifactFrameName({ view, theme }));
  const reportSize = useEffectEvent((size: FrameSize) => {
    onSize?.(size);
    onShown();
  });
  const reportProblem = useEffectEvent((problem: FrameProblem) => onProblem?.(problem));
  const reportAnswer = useEffectEvent((text: string | undefined) => onAnswer?.(text));
  const pressEscape = useEffectEvent(() => onEscape?.());
  const fail = useEffectEvent(() => onFailed());

  const { address } = shown;
  // In the commit that adds the frame, so before its first script and its `load`.
  useLayoutEffect(() => {
    const node = frame.current!;
    const start = watchStart(address);
    let loaded = false;
    // Known before the next paint: `load` may follow the first message at once.
    let heard = false;
    let inView = false;
    let problem = false;
    let size: FrameSize | undefined;
    let answer: string | undefined;
    let paint = 0;
    // The last ones of a paint, however many the content sends.
    const report = () => {
      paint ||= requestAnimationFrame(() => {
        paint = 0;
        if (answer !== undefined) {
          reportAnswer(answer);
          answer = undefined;
        }

        if (size) {
          reportSize(size);
          size = undefined;
          start.shown();
        }
      });
    };

    const unanswered = setTimeout(() => fail(), UNANSWERED_MS);
    let silence: ReturnType<typeof setTimeout> | undefined;
    const listenForSilence = () => {
      clearTimeout(silence);
      if (loaded && inView && !heard) {
        silence = setTimeout(() => fail(), SILENT_MS);
      }
    };

    const load = () => {
      clearTimeout(unanswered);
      if (loaded) {
        // The content left for another page.
        fail();
      } else {
        loaded = true;
        listenForSilence();
      }
    };

    const viewport = new IntersectionObserver(([entry]) => {
      inView = !!entry?.isIntersecting;
      listenForSilence();
    });

    const listen = (event: MessageEvent<unknown>) => {
      if (event.source !== node.contentWindow || event.origin !== 'null') {
        return;
      }

      const message = parseArtifactFrameMessage(event.data);
      if (message?.type === 'size') {
        heard = true;
        clearTimeout(unanswered);
        clearTimeout(silence);
        size = message;
        report();
      } else if (message?.type === 'answer') {
        answer = message.text;
        report();
      } else if (message?.type === 'error' && !problem) {
        problem = true;
        reportProblem({ reason: message.reason, detail: message.detail });
      } else if (message?.type === 'escape' && document.activeElement === node) {
        pressEscape();
      }
    };

    viewport.observe(node);
    node.addEventListener('load', load);
    window.addEventListener('message', listen);

    return () => {
      start.end();
      viewport.disconnect();
      node.removeEventListener('load', load);
      window.removeEventListener('message', listen);
      clearTimeout(unanswered);
      clearTimeout(silence);
      cancelAnimationFrame(paint);
      reportAnswer(undefined);
    };
  }, [address]);

  useEffect(() => {
    if (!waiting) {
      const message: ArtifactFrameThemeMessage = { type: 'theme', theme };
      // An opaque origin has no name, and there is nothing secret in it.
      frame.current?.contentWindow?.postMessage(message, '*');
    }
  }, [theme, waiting]);

  const inline = view === 'inline';

  return (
    <div
      className={cn('overflow-clip', boxClassName, waiting && !inline && 'opacity-0')}
      // Not 0: the content of a box without an area is never laid out in Chromium.
      style={{ ...boxStyle, ...(waiting && inline ? { height: 1 } : {}) }}
    >
      <iframe
        ref={frame}
        title={shown.title}
        src={shown.src}
        name={name}
        sandbox={ARTIFACT_FRAME_SANDBOX}
        allow=""
        referrerPolicy="no-referrer"
        className="block border-0"
        style={{
          width: '100%',
          height: inline ? FIRST_HEIGHT : '100%',
          ...(waiting && inline ? {} : style),
          // As the content's own: otherwise the browser paints an opaque background under it.
          colorScheme: theme,
          // Content without a background stands on ours, or on that of the theme it is shown in.
          ...(theme === resolvedTheme ? {} : { background: 'Canvas' }),
        }}
      />
    </div>
  );
}

/**
 * The one presentation of HTML an agent wrote, isolated from the application: an artifact in its
 * Session, and a document. What the content sends is untrusted; it
 * can change the size of its frame, show a line that it does not work, close a preview, and propose an
 * answer that only the person sends.
 */
export function AgentHtmlFrame({
  onStopped,
  ...props
}: FrameProps & {
  /** A line stands in place of the content: it failed, or it waits for the person to start it. */
  onStopped?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const { shown, view } = props;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'held' | 'loading' | 'shown' | 'failed'>(() =>
    frozeThePage(shown.address) ? 'held' : 'loading',
  );
  const stopped = state === 'held' || state === 'failed';
  const tellStopped = useEffectEvent(() => onStopped?.());
  useEffect(() => {
    if (stopped) {
      tellStopped();
    }
  }, [stopped]);

  const line =
    state === 'held' ? (
      <p className="py-1 text-body-sm text-content-muted">
        {t('agentHtml.froze')}{' '}
        <TextAction className="text-body-sm" onClick={() => setState('loading')}>
          {t('agentHtml.runAnyway')}
        </TextAction>
      </p>
    ) : state === 'failed' || (state === 'loading' && attempt > 0) ? (
      <ReadFailed
        text={t('agentHtml.failed')}
        retrying={state === 'loading'}
        onRetry={() => {
          if (state === 'failed') {
            setAttempt(attempt + 1);
            setState('loading');
          }
        }}
      />
    ) : state === 'loading' ? (
      <AgentHtmlLoading />
    ) : null;

  return (
    <>
      {line && (
        // In place of the content: a line of the answer, or at the top of the free space.
        <div
          className={
            view === 'inline'
              ? 'px-1'
              : cn('absolute inset-x-0 top-0 z-10 py-4', props.gutterClassName ?? 'px-5')
          }
        >
          {line}
        </div>
      )}
      {(state === 'loading' || state === 'shown') && (
        <StartedFrame
          key={attempt}
          {...props}
          waiting={state === 'loading'}
          onShown={() => setState('shown')}
          onFailed={() => setState('failed')}
        />
      )}
    </>
  );
}

/** Said beside the content, which may still be useful. */
export function FrameProblemNote({
  problem,
  className,
  children,
}: {
  problem: FrameProblem;
  className?: string;
  /** What can be done about it. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <InlineNote tone="attention" className={className}>
      {t(`agentHtml.${problem.reason}Problem`)}
      {children && <> {children}</>}
    </InlineNote>
  );
}
