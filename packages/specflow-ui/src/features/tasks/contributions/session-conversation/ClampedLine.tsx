import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';

/**
 * A text kept to two lines, with Show more / Show less when it is longer (the Task Goal's pattern,
 * as a text action: the notice keeps at most one icon). The toggle appears only when the text is
 * actually cut, measured on the rendered lines.
 */
export function ClampedLine({ text }: { readonly text: string }) {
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
        className={
          expanded ? 'block [overflow-wrap:anywhere]' : 'line-clamp-2 [overflow-wrap:anywhere]'
        }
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
