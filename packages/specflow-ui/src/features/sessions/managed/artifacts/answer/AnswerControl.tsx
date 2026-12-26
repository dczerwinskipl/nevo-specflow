import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Clock, type LucideIcon } from 'lucide-react';
import { Button, Spinner, cn } from '@nevo/ui';
import { artifactTime } from '../artifactTime';
import type { ShownArtifact } from '../artifactsPanel';
import { answerMessage } from './answerMessage';
import { useAnswerSender } from './answerSender';

/** Shorter than this nobody has read a new text, or seen where the button is now. */
const SEEN_MS = 600;

/** The place of a button is looked at this often, besides every scroll. */
const LOOK_MS = 100;

/**
 * Whether the button stood where it is, beside what is `shown` now, for long enough before a press.
 * The clock starts after the paint: until then, and while a script of the content holds the page, the
 * person sees and aims at what was there before. Whatever moves the button starts it again, also a
 * scroll or another proposal: content must not bring it under a pointer that is pressing something else.
 */
function useStoodStill(button: RefObject<HTMLButtonElement | null>, shown: string) {
  const since = useRef(Infinity);
  const place = useRef<{ left: number; top: number }>(undefined);
  const paint = useRef(0);
  const restart = () => {
    since.current = Infinity;
    cancelAnimationFrame(paint.current);
    paint.current = requestAnimationFrame(() => {
      paint.current = requestAnimationFrame(() => {
        since.current = performance.now();
      });
    });
  };

  /** Starts the clock again when the button is elsewhere than the last time. */
  const look = useEffectEvent(() => {
    const now = button.current?.getBoundingClientRect();
    const last = place.current;
    if (!now || (last && Math.abs(now.left - last.left) < 1 && Math.abs(now.top - last.top) < 1)) {
      return;
    }

    place.current = now;
    restart();
  });
  const begin = useEffectEvent(() => {
    place.current = undefined;
    look();
  });
  useLayoutEffect(() => {
    begin();
    const lookNow = () => look();
    const timer = setInterval(lookNow, LOOK_MS);
    window.addEventListener('scroll', lookNow, true);

    return () => {
      clearInterval(timer);
      cancelAnimationFrame(paint.current);
      window.removeEventListener('scroll', lookNow, true);
    };
  }, [shown]);

  return {
    restart,
    stoodStill: (event: MouseEvent) => {
      const { left, top } = event.currentTarget.getBoundingClientRect();
      const last = place.current;
      const moved = !last || Math.abs(left - last.left) >= 1 || Math.abs(top - last.top) >= 1;

      // The time of the press itself, not of its handling: the page may have been held meanwhile.
      return !moved && event.timeStamp - since.current >= SEEN_MS;
    },
  };
}

function Fact({ icon: FactIcon, children }: { icon: LucideIcon; children: string }) {
  return (
    <p className="flex items-start gap-1.5 text-body-sm text-content-muted">
      <span className="flex h-[1lh] shrink-0 items-center">
        <FactIcon aria-hidden className="size-4" />
      </span>
      {children}
    </p>
  );
}

/**
 * The end of a proposal that asks something: what the person chose in it, whole, and the button that
 * sends it. Both are the application's, outside the frame, so no script of the content can send. The
 * button sends the text it was drawn with, once both have stood still long enough to be read, and only
 * after the end of the text was on screen.
 */
export function AnswerControl({
  shown,
  text,
  docked = false,
  onSent,
}: {
  shown: ShownArtifact;
  /** Empty or absent while nothing is chosen. */
  text: string | undefined;
  /** At the end of the full preview, where a long text scrolls. */
  docked?: boolean;
  onSent?: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const textId = useId();
  const { sending, agent, sent, send } = useAnswerSender(shown);
  const [state, setState] = useState<'idle' | 'sending' | 'refused' | 'unconfirmed'>('idle');
  /** The text whose end was on screen. */
  const [readText, setReadText] = useState<string>();
  /** The text whose button was pressed too early, until it is sent or changes. */
  const [earlyText, setEarlyText] = useState<string>();
  if (earlyText !== undefined && earlyText !== text) {
    setEarlyText(undefined);
  }

  const whole = useRef<HTMLParagraphElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const end = useRef<HTMLDivElement>(null);
  /** The person has to see the rest first. */
  const more = sending === 'ready' && readText !== text;
  const { stoodStill, restart } = useStoodStill(
    button,
    JSON.stringify([text, sending, state, more]),
  );
  const noteEnd = () => {
    const box = whole.current;
    if (box && box.scrollTop + box.clientHeight >= box.scrollHeight - 1) {
      setReadText(text);
    }
  };

  const noteEndAtOnce = useEffectEvent(noteEnd);
  useLayoutEffect(() => noteEndAtOnce(), [text, sending]);
  if (!text || !sending || !send) {
    return null;
  }

  const press = async (event: MouseEvent) => {
    if (!stoodStill(event)) {
      // Said for the answer alone: who reads on presses again anyway.
      setEarlyText(more ? undefined : text);

      return;
    }

    if (more) {
      const box = whole.current!;
      // The last line stays, so nothing is passed over.
      box.scrollTop += box.clientHeight - (parseFloat(getComputedStyle(box).lineHeight) || 0);
      restart();
      noteEnd();

      return;
    }

    setEarlyText(undefined);
    setState('sending');
    // The button goes; the place where the result is said stays.
    end.current?.focus({ preventScroll: true });
    const outcome = await send(answerMessage(t('managedSession.artifacts.answer.to'), shown, text));
    setState(outcome === 'sent' ? 'idle' : outcome);
    if (outcome === 'sent') {
      onSent?.();
    }
  };

  const isSent = sent?.text === text;
  // Inline the notice above the Composer is in sight; the preview covers it.
  const reason =
    !docked || isSent || state === 'sending'
      ? undefined
      : sending === 'blocked'
        ? state === 'unconfirmed'
          ? 'unconfirmed'
          : 'blocked'
        : sending === 'ready' && state === 'refused'
          ? 'refused'
          : undefined;

  return (
    <div
      data-artifact-answer=""
      className={
        docked
          ? 'shrink-0 border-t border-divider bg-surface px-4 py-4 sm:px-6'
          : isSent
            ? 'mt-3'
            : 'mt-4 mb-3'
      }
    >
      <div
        className={cn(
          'grid gap-3',
          // On the edges of a component shown there, as the Runtime lays it out.
          docked && 'mx-auto max-w-[1100px] sm:grid-cols-[1fr_auto] sm:items-end sm:gap-6',
        )}
      >
        {!isSent && (
          <div className="grid min-w-0 gap-1">
            <h3 className="text-body-sm font-semibold text-content-secondary">
              {t(`managedSession.artifacts.answer.${sent ? 'changed' : 'yours'}`)}
            </h3>
            <p
              // Another text is read from its start.
              key={text}
              ref={whole}
              id={textId}
              onScroll={noteEnd}
              className={cn(
                'whitespace-pre-wrap wrap-anywhere text-body-md text-content-primary',
                docked &&
                  // Half a line at the edge shows that there is more.
                  'max-h-[min(40dvh,12.5lh)] max-w-content-narrow overflow-y-auto overscroll-contain',
              )}
            >
              {text}
            </p>
          </div>
        )}
        <div
          ref={end}
          role={isSent || state !== 'idle' ? 'status' : undefined}
          tabIndex={-1}
          className={cn(
            'grid gap-1.5 outline-none',
            !isSent && 'min-h-control-height-default content-center justify-items-start',
            // As wide for each name of the button and the line beside it, so the text does not wrap anew.
            docked && 'sm:min-w-70 sm:justify-items-end',
          )}
        >
          {state === 'sending' ? (
            <Spinner size="sm" label={t('managedSession.sending')} />
          ) : isSent ? (
            <Fact icon={Check}>
              {t('managedSession.artifacts.answer.sent', {
                time: artifactTime(t, sent.at, i18n.language),
              })}
            </Fact>
          ) : sending === 'working' ? (
            <Fact icon={Clock}>{t('managedSession.artifacts.answer.working', { agent })}</Fact>
          ) : (
            <div className={cn('flex items-center gap-3', docked && 'sm:flex-row-reverse')}>
              <Button
                ref={button}
                className="shrink-0"
                variant={sending === 'ready' && !more ? 'primary' : 'secondary'}
                disabled={sending !== 'ready'}
                aria-describedby={textId}
                onClick={(event) => void press(event)}
              >
                {t(`managedSession.artifacts.answer.${more ? 'more' : 'send'}`)}
              </Button>
              {/* Beside the button and no higher than it: a button that moves would wait again. */}
              <p
                role={state === 'idle' ? 'status' : undefined}
                className={cn(
                  'text-body-sm text-content-muted',
                  docked && 'sm:max-w-32 sm:text-end',
                )}
              >
                {earlyText === text && sending === 'ready' && !more
                  ? t('managedSession.artifacts.answer.pressAgain')
                  : null}
              </p>
            </div>
          )}
          {reason && (
            <p className="text-body-sm text-content-muted">
              {t(`managedSession.artifacts.answer.${reason}`)}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
