import { useState, type ReactNode } from 'react';
import { DisclosureToggle } from '../../../../../shared/actions';
import { Fact } from './Fact';
import { Behind } from './Row';

/** The status, with what else there is to know (files, a command) behind a disclosure at its end. */
export function StatusFact({
  tone = 'attention',
  title,
  detail,
  show,
  children,
}: {
  readonly tone?: 'success' | 'attention' | 'danger' | 'info';
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  /** What the disclosure of `children` is called. */
  readonly show: string;
  readonly children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Fact
      tone={tone}
      title={title}
      detail={detail}
      action={
        children ? (
          <DisclosureToggle expanded={open} onClick={() => setOpen(!open)}>
            {show}
          </DisclosureToggle>
        ) : undefined
      }
    >
      {children && open ? <Behind>{children}</Behind> : null}
    </Fact>
  );
}
