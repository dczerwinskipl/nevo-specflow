import { useState, type ReactNode } from 'react';
import { InlineNote, type InlineNoteTone } from '@nevo/ui';
import { DisclosureToggle } from '../../../../../shared/actions';
import { Behind } from './Row';

/**
 * The status of the Close dialog, with what else there is to know (files, a command) behind a
 * disclosure at its end, as at a {@link Row}.
 */
export function StatusFact({
  tone = 'attention',
  title,
  detail,
  show,
  children,
}: {
  readonly tone?: InlineNoteTone;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  /** What the disclosure of `children` is called. */
  readonly show: string;
  readonly children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const discloses = Boolean(children);

  return (
    <InlineNote
      tone={tone}
      title={title}
      end={
        discloses ? (
          <DisclosureToggle expanded={open} onClick={() => setOpen(!open)}>
            {show}
          </DisclosureToggle>
        ) : undefined
      }
      details={discloses && open ? <Behind>{children}</Behind> : undefined}
    >
      {detail}
    </InlineNote>
  );
}
