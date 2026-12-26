import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import { DisclosureToggle } from '../../../../../shared/actions';
import { MONO } from '../CloseGroup';

/** What stops the Close, in one line; the files behind it only when the person asks for them. */
export function FilesBehindLink({
  text,
  paths = [],
  count = paths.length,
  children,
}: {
  readonly text: ReactNode;
  readonly paths?: readonly string[];
  /** All the files, when `paths` names only the first ones. */
  readonly count?: number;
  /** More about the files, shown with them. */
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const more = count - paths.length;

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Typography
          as="p"
          variant="body-md"
          className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]"
        >
          {text}
        </Typography>
        {paths.length > 0 ? (
          <DisclosureToggle expanded={open} onClick={() => setOpen(!open)}>
            {t('workflowExecution.close.showFiles')}
          </DisclosureToggle>
        ) : null}
      </div>
      {open ? (
        <>
          <ul className="grid list-disc gap-0.5 pl-5 text-body-sm marker:text-content-muted">
            {paths.map((path) => (
              <li key={path} className={MONO}>
                {path}
              </li>
            ))}
            {more > 0 ? (
              <li className="list-none text-content-muted">
                {t('workflowExecution.exit.more', { count: more })}
              </li>
            ) : null}
          </ul>
          {children}
        </>
      ) : null}
    </div>
  );
}
