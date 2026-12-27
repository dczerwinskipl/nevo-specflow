import { AccentBlock, ProgressDistribution, Skeleton, Typography, cn } from '@nevo/ui';
import type {
  ChangeRequest,
  ChangeRequestCheck,
  HostingProvider,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { ciResult, duration, endedText, openText } from './changeRequestView';
import { resultParts } from './checkRows';
import { ExternalLink } from './ExternalLink';
import { MergeLine } from './MergeLine';

const accents = {
  running: 'border-action-primary',
  failed: 'border-status-danger',
  passed: 'border-status-success',
  waiting: 'border-border-strong',
  'not-started': 'border-border-strong',
  none: 'border-border-strong',
} as const;

/** What the chosen pull request came to: the result of CI and whether it can be merged, or how it ended. */
export function CiResult({
  provider,
  changeRequest,
  checks,
  loading,
  integration,
  stale,
  mergeNote,
  onUpdateBranch,
}: {
  readonly provider: HostingProvider;
  readonly changeRequest: ChangeRequest;
  readonly checks: readonly ChangeRequestCheck[] | undefined;
  /** The checks are being read for the first time. */
  readonly loading: boolean;
  readonly integration: string | undefined;
  /** What is shown is old: how long something has been running is not known. */
  readonly stale: boolean;
  /** Said under a merge line that has nothing else to say. */
  readonly mergeNote: string | undefined;
  readonly onUpdateBranch: () => void;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { state, ci, url, merge } = changeRequest;
  const open = state === 'open';
  const title = open
    ? ci
      ? ciResult(ci.result)
      : openText(changeRequest)
    : endedText(changeRequest, integration, now, i18n.language);
  const accent =
    state === 'merged' ? accents.passed : open && ci ? accents[ci.result] : accents['not-started'];
  const counts =
    ci && ci.total > 0 && ci.result !== 'not-started'
      ? t(ci.required ? 'git.changeRequests.requiredChecks' : 'git.changeRequests.checks', {
          passed: ci.passed,
          count: ci.total,
        })
      : undefined;
  const time =
    !open || ci?.seconds === undefined || ci.result === 'waiting'
      ? undefined
      : ci.result === 'running'
        ? stale
          ? undefined
          : t('git.changeRequests.runningFor', { duration: duration(ci.seconds, i18n.language) })
        : duration(ci.seconds, i18n.language);

  const parts = ci && resultParts(ci, checks);

  return (
    <AccentBlock bleed="narrow" className={cn(accent)} data-ci-result={ci?.result ?? 'unknown'}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Typography as="h2" variant="section-title" className="text-content-primary">
          {say(title)}
        </Typography>
        <ExternalLink href={url}>{t(`git.changeRequests.openOn.${provider.id}`)}</ExternalLink>
      </div>
      {ci && counts ? (
        <>
          {parts ? (
            <ProgressDistribution parts={parts} aria-label={counts} className="mt-2.5" />
          ) : loading ? (
            // Keeps the place of the bar.
            <Skeleton className="mt-2.5 h-1.5" />
          ) : null}
          <p className="mt-1.5 text-body-sm text-content-secondary">
            {[counts, time].filter(Boolean).join(' · ')}
          </p>
        </>
      ) : null}
      {/* An old answer must not say that it can be merged. */}
      {merge && !stale ? (
        <div className="mt-4">
          <MergeLine
            provider={provider}
            changeRequest={changeRequest}
            merge={merge}
            note={mergeNote}
            onUpdateBranch={merge.base === integration ? onUpdateBranch : undefined}
          />
        </div>
      ) : null}
    </AccentBlock>
  );
}
