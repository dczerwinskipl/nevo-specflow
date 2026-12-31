import { useId, type ReactNode } from 'react';
import { Icon, Spinner, type IconGlyph } from '@nevo/ui';
import { GitPullRequestDraft } from 'lucide-react';

const TONES = {
  success: ['circle-check', 'text-status-success'],
  attention: ['triangle-alert', 'text-status-attention'],
  danger: ['circle-alert', 'text-status-danger'],
  info: ['info', 'text-content-muted'],
  waits: ['clock', 'text-content-muted'],
  draft: [GitPullRequestDraft, 'text-content-muted'],
} as const satisfies Record<string, readonly [IconGlyph, string]>;

export type StatusTone = keyof typeof TONES | 'busy';

/** The one line about the merge in the band with the result of CI, with its action at the end. */
export function StatusLine({
  tone,
  title,
  detail,
  end,
  children,
}: {
  readonly tone: StatusTone;
  readonly title: string;
  readonly detail?: ReactNode;
  readonly end?: ReactNode;
  /** A list under it, labelled by the title. */
  readonly children?: (titleId: string) => ReactNode;
}) {
  const titleId = useId();

  return (
    <div className="grid min-w-0 gap-2">
      {/* The icon stays beside the title when a button makes the line taller. */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 text-body-sm text-content-secondary">
        <div className="flex min-w-0 flex-1 basis-40 items-start gap-2">
          <span className="flex h-[1lh] shrink-0 items-center text-label-md">
            {tone === 'busy' ? (
              <Spinner size="sm" />
            ) : (
              <Icon name={TONES[tone][0]} size="sm" className={TONES[tone][1]} aria-hidden="true" />
            )}
          </span>
          <div className="grid min-w-0 gap-1" role="status">
            <div
              id={titleId}
              className="text-label-md text-content-primary [overflow-wrap:anywhere]"
            >
              {title}
            </div>
            {detail ? <div>{detail}</div> : null}
          </div>
        </div>
        {end ? <div className="flex">{end}</div> : null}
      </div>
      {children?.(titleId)}
    </div>
  );
}
