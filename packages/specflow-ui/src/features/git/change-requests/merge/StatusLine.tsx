import { createContext, useContext, type ReactNode } from 'react';
import { Icon, Spinner, type IconGlyph } from '@nevo/ui';
import { GitPullRequestDraft } from 'lucide-react';
import { productIcons } from '../../../../shared/product-icons';
import type { PullIcon } from '../../repository/model/pulls';

const TONES = {
  success: ['circle-check', 'text-status-success'],
  /** True, and still not everything: green would say too much. */
  passed: ['check', 'text-content-muted'],
  attention: ['triangle-alert', 'text-status-attention'],
  danger: ['circle-alert', 'text-status-danger'],
  info: ['info', 'text-content-muted'],
  waits: ['clock', 'text-content-muted'],
  draft: [GitPullRequestDraft, 'text-content-muted'],
  commits: [productIcons.commit, 'text-content-muted'],
} as const satisfies Record<string, readonly [IconGlyph, string]>;

export type StatusTone = keyof typeof TONES | 'busy';

/** What the rules of a pull request found, as a line shows it; `state` has the icon of its pull request. */
export const toneOf = (icon: Exclude<PullIcon, 'state'>): StatusTone =>
  icon === 'reading' ? 'busy' : icon === 'ready' ? 'success' : icon;

/** The id for the title of the one line inside, for a heading that is described by it. */
export const StatusTitleId = createContext<string | undefined>(undefined);

/**
 * One thing that a page of Git says of a pull request: its icon, a line with at most one more under
 * it, and what to do about it. The Branch page and CI/CD use the same one.
 */
export function StatusLine({
  tone,
  title,
  detail,
  link,
  end,
  step,
  isQuiet = false,
}: {
  /** An element is an icon of its own; `none`: it goes on with the line above it. */
  readonly tone: StatusTone | 'none' | { readonly icon: ReactNode };
  readonly title: string;
  readonly detail?: ReactNode;
  /** A text action or a link at the end of the line, and under the text where there is no room. */
  readonly link?: ReactNode;
  /** The same for a button. */
  readonly end?: ReactNode;
  /** What helps, always under the text. */
  readonly step?: ReactNode;
  /** It is there with the page, so a change of it is not read out. */
  readonly isQuiet?: boolean;
}) {
  const titleId = useContext(StatusTitleId);

  return (
    <div className="grid min-w-0 gap-2 text-body-sm pointer-coarse:text-body-md">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2">
          <span className="flex h-[1lh] w-3.5 shrink-0 items-center justify-center">
            {tone === 'none' ? null : typeof tone === 'object' ? (
              tone.icon
            ) : tone === 'busy' ? (
              <Spinner size="sm" />
            ) : (
              <Icon name={TONES[tone][0]} size="sm" className={TONES[tone][1]} aria-hidden="true" />
            )}
          </span>
          <div
            className="grid min-w-0"
            data-status-text=""
            {...(isQuiet ? {} : { role: 'status' })}
          >
            <div id={titleId} className="text-content-primary [overflow-wrap:anywhere]">
              {title}
            </div>
            {detail ? <div className="text-content-secondary">{detail}</div> : null}
          </div>
        </div>
        {link ? (
          // On touch its 44 px reach over the texts around it, where nothing else is pressed.
          <div className="flex min-h-[1lh] items-center pl-5.5 pointer-coarse:-my-2.5 pointer-coarse:min-h-11">
            {link}
          </div>
        ) : null}
        {end ? <div className="flex pl-5.5 pointer-fine:-my-1">{end}</div> : null}
      </div>
      {step ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-5.5">{step}</div>
      ) : null}
    </div>
  );
}
