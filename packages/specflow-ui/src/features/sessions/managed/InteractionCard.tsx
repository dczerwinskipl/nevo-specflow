import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';

/**
 * What the owner has to answer, above the Composer: a question or a permission of the Session, and
 * what a workflow asks there. Long content scrolls inside, above `footer`, which always stays in
 * view; the corners are its notice's.
 */
export function InteractionCard({
  children,
  footer,
}: {
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <section
      aria-label={t('managedSession.responseRequired')}
      data-interaction-prompt="true"
      className="flex max-h-[40dvh] flex-col overflow-hidden rounded-[inherit] border border-border-subtle"
    >
      <div className="scrollbar-subtle grid min-h-0 gap-3 overflow-y-auto p-4">
        <Typography as="h2" variant="title-sm">
          {t('managedSession.responseRequired')}
        </Typography>
        {children}
      </div>
      {footer ? (
        <div className="grid shrink-0 gap-3 border-t border-border-subtle p-4">{footer}</div>
      ) : null}
    </section>
  );
}
