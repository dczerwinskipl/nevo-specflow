import {
  forwardRef,
  isValidElement,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { cn } from '../../../lib';
import { Icon, type IconGlyph } from '../../foundations/Icon';
import { toneIconClasses, toneIcons } from '../toneIcons';

export type InlineNoteTone = 'info' | 'success' | 'attention' | 'danger';

export interface InlineNoteProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** The status in one line; `children` then explain it under the title. */
  title?: ReactNode;
  /** What to do about it: under the text of a titled note, else after the text (text actions). */
  actions?: ReactNode;
  /**
   * One action, or the control of a disclosure, at the end of a titled note: centred against the title
   * and its text, under them when they do not fit side by side.
   */
  end?: ReactNode;
  /** More on request (such as what Git printed), last and on the edge of the text. */
  details?: ReactNode;
  /** `info` is a calm explanation; `success` a finished or ready state; `attention` a caveat the reader should not miss; `danger` a failure or a missing required thing. */
  tone?: InlineNoteTone;
  /** Override the tone icon, with a small `Spinner` while something runs. Pass null to show the text alone. */
  icon?: IconGlyph | ReactElement | null;
  /**
   * The live region: the title and its text only, so that opening `details` is not announced. It
   * stays the same element while the texts of a titled note change.
   */
  announce?: 'status' | 'alert';
}

const shown = (part: ReactNode) => part !== undefined && part !== null && part !== false;

/**
 * A status or an explanation with a leading icon and no container, quieter than `Alert`: the status
 * of a dialog, a fact or caveat that belongs to the content next to it, or the reason an action is
 * unavailable. Every message has the same icon size, gap and alignment. The icon is decorative
 * (`info` is muted, the other tones take the status colour); the text carries the meaning. It has no
 * live-region role of its own: pass `announce` when it must be announced.
 */
export const InlineNote = forwardRef<HTMLElement, InlineNoteProps>(function InlineNote(
  { actions, announce, children, className, details, end, icon, title, tone = 'info', ...props },
  ref,
) {
  const resolvedIcon = icon === undefined ? toneIcons[tone] : icon;
  const titled = shown(title);
  const composed = titled || shown(actions) || shown(details);
  // A title, buttons or a disclosure are not phrasing content, so they cannot stand in a paragraph.
  const Root = composed ? 'div' : 'p';

  return (
    <Root
      ref={ref as Ref<HTMLDivElement & HTMLParagraphElement>}
      className={cn(
        'flex min-w-0 items-start gap-2 text-body-sm text-content-secondary',
        className,
      )}
      role={composed ? undefined : announce}
      {...props}
    >
      {resolvedIcon ? (
        // One line box tall: the icon is centred on the first line, however many lines follow.
        <span className={cn('flex h-[1lh] shrink-0 items-center', titled && 'text-label-md')}>
          {isValidElement(resolvedIcon) ? (
            resolvedIcon
          ) : (
            <Icon
              name={resolvedIcon}
              size="sm"
              aria-hidden="true"
              className={tone === 'info' ? 'text-content-muted' : toneIconClasses[tone]}
            />
          )}
        </span>
      ) : null}
      {composed ? (
        <div className="grid min-w-0 flex-1 gap-1">
          {titled ? (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="grid min-w-0 flex-1 basis-48 gap-1">
                <div className="grid min-w-0 gap-1" role={announce}>
                  <div className="text-label-md text-content-primary wrap-anywhere">{title}</div>
                  {shown(children) ? (
                    <div className="min-w-0 wrap-anywhere empty:hidden">{children}</div>
                  ) : null}
                </div>
                {shown(actions) ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
                    {actions}
                  </div>
                ) : null}
              </div>
              {end}
            </div>
          ) : (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 wrap-anywhere" role={announce}>
                {children}
              </span>
              {actions}
            </div>
          )}
          {details}
        </div>
      ) : (
        <span className="min-w-0">{children}</span>
      )}
    </Root>
  );
});
