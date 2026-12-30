import { useId, useState, type ReactNode } from 'react';
import { InlineNote, Spinner, type InlineNoteTone } from '@nevo/ui';
import { DisclosureToggle } from '../actions';
import { Behind } from './Row';

/** What a dialog says is going on. */
export interface DialogStatus {
  /** `attention` unless given; `busy` while it waits; `plain` under a status that has the icon. */
  readonly tone?: InlineNoteTone | 'busy' | 'plain';
  readonly title: string;
  readonly detail?: ReactNode;
  /** What the disclosure of `behind` is called. */
  readonly show?: string;
  /** Files, a command: closed at first. */
  readonly behind?: ReactNode;
  /** A choice the status asks for. */
  readonly below?: ReactNode;
  /** Not a live region: the dialog announces what happens itself (`useAnnouncer`). */
  readonly silent?: boolean;
}

/**
 * The status of a dialog, with what else there is to know behind a disclosure at its end, as
 * at a {@link Row}. It stays mounted while the status changes, so that a state that changes by itself
 * is announced: its title and its line, never what the person opens.
 */
export function StatusFact({
  tone = 'attention',
  title,
  detail,
  show,
  behind,
  below,
  silent = false,
}: DialogStatus) {
  const titleId = useId();
  const [disclosed, setDisclosed] = useState({ title, open: false });
  // Another status starts closed.
  if (disclosed.title !== title) {
    setDisclosed({ title, open: false });
  }

  const { open } = disclosed;

  return (
    <InlineNote
      announce={silent ? undefined : 'status'}
      {...(tone === 'busy'
        ? { icon: <Spinner size="sm" /> }
        : tone === 'plain'
          ? { icon: null }
          : { tone })}
      title={<span id={titleId}>{title}</span>}
      end={
        behind ? (
          <DisclosureToggle
            aria-describedby={titleId}
            expanded={open}
            onClick={() => setDisclosed({ title, open: !open })}
          >
            {show}
          </DisclosureToggle>
        ) : undefined
      }
      details={behind && open ? <Behind>{behind}</Behind> : below}
    >
      {detail}
    </InlineNote>
  );
}
