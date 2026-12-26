import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DisclosureToggle } from '../../../../../shared/actions';
import { MONO } from '../CloseGroup';
import { Fact } from './Fact';

/** What stops the Close and what to do; the files behind it only when the person asks for them. */
export function BlockerFact({
  tone = 'attention',
  title,
  detail,
  paths = [],
  count = paths.length,
  action,
  children,
}: {
  readonly tone?: 'attention' | 'info';
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly paths?: readonly string[];
  /** All the files, when `paths` names only the first ones. */
  readonly count?: number;
  /** What helps against it, for a blocker without files. */
  readonly action?: ReactNode;
  /** More about the files, shown with them. */
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const more = count - paths.length;

  return (
    <Fact
      tone={tone}
      title={title}
      detail={detail}
      action={
        paths.length > 0 ? (
          <DisclosureToggle expanded={open} onClick={() => setOpen(!open)}>
            {t('workflowExecution.close.showFiles')}
          </DisclosureToggle>
        ) : (
          action
        )
      }
    >
      {open ? (
        <div className="grid min-w-0 gap-2">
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
        </div>
      ) : null}
    </Fact>
  );
}
