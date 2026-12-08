import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@nevo/ui';
import { TextAction } from '../../../../shared/actions';
import { NOTICE_BRIEF_SCROLL_CAP } from './SessionNoticeLayout';

/**
 * A text kept to two lines, with Show more / Show less when it is longer (the Task Goal's pattern,
 * as a text action: the notice keeps at most one icon). The toggle appears only when the text is
 * actually cut, measured on the rendered lines. Expanded, it keeps the notice's cap and scrolls
 * inside, so a long text never pushes the Composer off a short screen.
 */
export function ClampedLine({
  text,
  label,
}: {
  readonly text: string;
  /** The expanded text's accessible name (it is a region one can scroll). */
  readonly label: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || expanded) {
      return;
    }

    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(element);

    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <>
      <span
        ref={ref}
        // A part that scrolls is reachable by keyboard.
        {...(expanded ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
        className={cn(
          '[overflow-wrap:anywhere]',
          expanded
            ? cn(
                'block rounded-control-inline focus-visible:outline-2 focus-visible:outline-focus-ring',
                NOTICE_BRIEF_SCROLL_CAP,
              )
            : 'line-clamp-2',
        )}
      >
        {text}
      </span>
      {cut || expanded ? (
        <TextAction
          className="text-body-sm"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? t('workflowExecution.now.showLess') : t('workflowExecution.now.showMore')}
        </TextAction>
      ) : null}
    </>
  );
}
