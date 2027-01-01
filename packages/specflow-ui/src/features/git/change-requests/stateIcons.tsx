import { Icon, Spinner, cn, type IconGlyph } from '@nevo/ui';
import type {
  ChangeRequest,
  ChangeRequestCheck,
  ChangeRequestHeadline,
  CiSummary,
} from '@nevo/specflow-contracts/specs';
import {
  CircleDashed,
  CircleSlash,
  CircleX,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from 'lucide-react';
import { CI_HEADLINES } from './changeRequestView';

type State = CiSummary['result'] | ChangeRequestCheck['state'];

const glyphs: Record<Exclude<State, 'running'>, { icon: IconGlyph; className: string }> = {
  passed: { icon: 'circle-check', className: 'text-status-success' },
  failed: { icon: CircleX, className: 'text-status-danger' },
  cancelled: { icon: CircleX, className: 'text-status-danger' },
  'not-started': { icon: CircleDashed, className: 'text-content-muted' },
  none: { icon: CircleDashed, className: 'text-content-muted' },
  expected: { icon: CircleDashed, className: 'text-content-muted' },
  queued: { icon: CircleDashed, className: 'text-content-muted' },
  waiting: { icon: 'clock', className: 'text-content-muted' },
  skipped: { icon: CircleSlash, className: 'text-content-muted' },
};

/** The state of CI or of one check. The text beside it says the same. */
export function CiStateIcon({ state }: { readonly state: State }) {
  if (state === 'running') {
    return <Spinner size="sm" className="shrink-0 text-status-info" />;
  }

  const { icon, className } = glyphs[state];

  return <Icon name={icon} size="sm" className={cn('shrink-0', className)} />;
}

/** What stands beside the headline of an open pull request. */
export function HeadlineIcon({ headline }: { readonly headline: ChangeRequestHeadline }) {
  const ci = CI_HEADLINES[headline];
  if (ci) {
    return <CiStateIcon state={ci} />;
  }

  return headline === 'ready' ? (
    <CiStateIcon state="passed" />
  ) : headline === 'queued' || headline === 'review' ? (
    <CiStateIcon state="waiting" />
  ) : (
    <Icon name="triangle-alert" size="sm" className="shrink-0 text-status-attention" />
  );
}

/** Whether a pull request is open, a draft, merged or closed. */
export function ChangeRequestIcon({
  changeRequest: { state, draft },
  size = 'md',
  className,
}: {
  readonly changeRequest: Pick<ChangeRequest, 'state' | 'draft'>;
  readonly size?: 'sm' | 'md';
  readonly className?: string;
}) {
  const open = state === 'open' && !draft;
  const icon =
    state === 'merged'
      ? GitMerge
      : state === 'closed'
        ? GitPullRequestClosed
        : draft
          ? GitPullRequestDraft
          : GitPullRequest;

  return (
    <Icon
      name={icon}
      size={size}
      className={cn('shrink-0', open ? 'text-content-secondary' : 'text-content-muted', className)}
    />
  );
}
