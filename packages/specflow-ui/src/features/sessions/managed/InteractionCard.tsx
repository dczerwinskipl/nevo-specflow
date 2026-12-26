import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';

/** Whether `scroller` has more than it shows, as its size and its content's change. */
function useOverflows(scroller: HTMLElement | null) {
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    if (!scroller || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(() =>
      setOverflows(scroller.scrollHeight > scroller.clientHeight),
    );
    observer.observe(scroller);
    if (scroller.firstElementChild) {
      observer.observe(scroller.firstElementChild);
    }

    return () => observer.disconnect();
  }, [scroller]);

  return overflows;
}

/**
 * What the owner has to answer, above the Composer: a question or a permission of the Session, and
 * what a workflow asks there. Long content scrolls inside, above `footer`, which always stays in
 * view, and is a tab stop while it overflows, to scroll it with the keyboard; the corners are its
 * notice's.
 */
export function InteractionCard({
  children,
  footer,
}: {
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const overflows = useOverflows(scroller);

  return (
    <section
      aria-label={t('managedSession.responseRequired')}
      data-interaction-prompt="true"
      className="flex max-h-[40dvh] flex-col overflow-hidden rounded-[inherit] border border-border-subtle"
    >
      <div
        ref={setScroller}
        {...(overflows
          ? { role: 'group', tabIndex: 0, 'aria-label': t('managedSession.responseRequired') }
          : {})}
        className="scrollbar-subtle min-h-0 overflow-y-auto rounded-t-[inherit] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
      >
        <div className="grid gap-3 p-4">
          <Typography as="h2" variant="title-sm">
            {t('managedSession.responseRequired')}
          </Typography>
          {children}
        </div>
      </div>
      {footer ? (
        <div className="grid shrink-0 gap-3 border-t border-border-subtle p-4">{footer}</div>
      ) : null}
    </section>
  );
}
