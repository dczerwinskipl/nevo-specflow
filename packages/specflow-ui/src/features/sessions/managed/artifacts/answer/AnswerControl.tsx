import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Clock, type LucideIcon } from 'lucide-react';
import { Button, Spinner, cn } from '@nevo/ui';
import { artifactTime } from '../artifactTime';
import type { ShownArtifact } from '../artifactsPanel';
import { answerMessage } from './answerMessage';
import { useAnswerSender } from './answerSender';

/** Shorter than this nobody has read a new text, or seen that the button moved. */
const SEEN_MS = 600;

/**
 * When what is on screen now was painted. Until then, and while a script of the content holds the
 * page, the person still sees and aims at what was there before.
 */
function useSeenSince(shown: string) {
  const since = useRef(Infinity);
  useLayoutEffect(() => {
    since.current = Infinity;
    let paint = requestAnimationFrame(() => {
      paint = requestAnimationFrame(() => {
        since.current = performance.now();
      });
    });

    return () => cancelAnimationFrame(paint);
  }, [shown]);

  return since;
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
 * button sends the text it was drawn with, once that text has stood still long enough to be read.
 */
export function AnswerControl({
  shown,
  text,
  above = '',
  docked = false,
  onSent,
}: {
  shown: ShownArtifact;
  /** `''` while nothing is chosen. */
  text: string;
  /** What of the content decides where the button is: a change of it moves the button. */
  above?: string;
  /** At the end of the full preview, where a long text scrolls. */
  docked?: boolean;
  onSent?: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { sending, agent, send } = useAnswerSender();
  const [sent, setSent] = useState<{ text: string; at: string }>();
  const [state, setState] = useState<'idle' | 'sending' | 'failed'>('idle');
  const whole = useRef<HTMLParagraphElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const seenSince = useSeenSince(JSON.stringify([text, above, sending, state]));
  if (!text || !sending || !send) {
    return null;
  }

  const press = async (event: MouseEvent) => {
    // The time of the press itself, not of its handling: the page may have been held meanwhile.
    if (event.timeStamp - seenSince.current < SEEN_MS) {
      return;
    }

    const { scrollTop, clientHeight, scrollHeight } = whole.current!;
    if (scrollTop + clientHeight < scrollHeight - 1) {
      whole.current!.scrollTo({ top: scrollHeight });

      return;
    }

    setState('sending');
    // The button goes; the place where the result is said stays.
    end.current?.focus({ preventScroll: true });
    const taken = await send(answerMessage(t('managedSession.artifacts.answer.to'), shown, text));
    setState(taken ? 'idle' : 'failed');
    if (taken) {
      setSent({ text, at: new Date().toISOString() });
      onSent?.();
    }
  };

  const isSent = sent?.text === text;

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
            docked && 'sm:justify-items-end',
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
            <Button
              variant={sending === 'ready' ? 'primary' : 'secondary'}
              disabled={sending !== 'ready'}
              onClick={(event) => void press(event)}
            >
              {t('managedSession.artifacts.answer.send')}
            </Button>
          )}
          {docked && state === 'failed' && (
            <p className="text-body-sm text-content-muted">
              {t('managedSession.artifacts.answer.failed')}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
