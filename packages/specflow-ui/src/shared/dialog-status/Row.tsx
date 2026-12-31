import { useId, useState, type ReactNode } from 'react';
import { Icon } from '@nevo/ui';
import { DisclosureToggle, TextAction } from '../actions';

/** The rows under the status; on touch as far apart as their targets are tall. */
export function Rows({
  label,
  children,
}: {
  readonly label?: string;
  readonly children: ReactNode;
}) {
  return (
    <ul className="grid min-w-0 gap-3 pointer-coarse:gap-5" aria-label={label}>
      {children}
    </ul>
  );
}

export interface RowAction {
  readonly label: string;
  readonly onSelect: () => void;
  readonly busy?: boolean;
  readonly disabled?: boolean;
}

/**
 * One line of a dialog under its status, without an icon (but `attention`): a short name, and at the right edge
 * one action or the disclosure of what is behind it (`show`). A row with both opens at its name.
 */
export function Row({
  name,
  quiet = false,
  attention = false,
  show,
  hide = show,
  action,
  link,
  outcome,
  children,
}: {
  readonly name: string;
  /** A plain fact among others, in their size and colour. */
  readonly quiet?: boolean;
  /** Something to notice before the dialog goes on, with nothing to decide. Not with an `action`. */
  readonly attention?: boolean;
  /** What the disclosure of `children` is called when it is all the row offers. */
  readonly show?: string;
  /** The same while it is open; `show` unless given. */
  readonly hide?: string | undefined;
  readonly action?: RowAction | undefined;
  /** Where the row leads, in place of an action. */
  readonly link?: ReactNode;
  /** Why the action did not work. */
  readonly outcome?: ReactNode;
  /** Files, commands, reasons: closed at first. */
  readonly children?: ReactNode;
}) {
  const nameId = useId();
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen(!open);
  const discloses = Boolean(children);

  return (
    <li className="grid min-w-0 gap-2" data-dialog-row="">
      <div
        className={`flex min-w-0 items-baseline justify-between gap-x-4 ${quiet ? 'text-body-sm text-content-secondary' : 'text-body-md'}`}
      >
        {discloses && action ? (
          <DisclosureToggle
            id={nameId}
            expanded={open}
            className="min-w-0 text-body-md font-normal text-content-primary [overflow-wrap:anywhere]"
            onClick={toggle}
          >
            {name}
          </DisclosureToggle>
        ) : (
          <span className="flex min-w-0 gap-2 [overflow-wrap:anywhere]">
            {attention ? (
              <Icon
                name="triangle-alert"
                size="sm"
                aria-hidden="true"
                className="h-[1lh] shrink-0 text-status-attention"
              />
            ) : null}
            {/* The control at the end stands on the line of the text, not of the icon. */}
            <span id={nameId} className="min-w-0 self-baseline">
              {name}
            </span>
          </span>
        )}
        {action ? (
          <TextAction
            className="shrink-0 text-body-sm"
            aria-describedby={nameId}
            disabled={action.busy === true || action.disabled}
            aria-busy={action.busy ? true : undefined}
            onClick={action.onSelect}
          >
            {action.label}
          </TextAction>
        ) : discloses ? (
          <DisclosureToggle
            className="shrink-0"
            aria-describedby={nameId}
            expanded={open}
            onClick={toggle}
          >
            {open ? hide : show}
          </DisclosureToggle>
        ) : link ? (
          // As tall as a disclosure, so the rows stand at the same distance.
          <span className="inline-flex min-h-6 shrink-0 items-center">{link}</span>
        ) : null}
      </div>
      {outcome}
      {discloses && open ? <Behind>{children}</Behind> : null}
    </li>
  );
}

/** What a disclosure of a dialog opens. */
export function Behind({ children }: { readonly children: ReactNode }) {
  return <div className="grid min-w-0 gap-2 text-body-sm text-content-secondary">{children}</div>;
}
