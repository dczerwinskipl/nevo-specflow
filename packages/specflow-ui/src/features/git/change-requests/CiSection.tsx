import type { ReactNode } from 'react';
import { ProgressDistribution, Skeleton, Spinner } from '@nevo/ui';
import type {
  ChangeRequest,
  ChangeRequestCheck,
  HostingProvider,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import type { PullFacts } from '../repository/reads/usePullFacts';
import { Note, Section } from '../repository/sections/Section';
import { ciResult, duration } from './changeRequestView';
import { resultParts } from './checkRows';
import { CommitText } from './CommitText';
import { commitText } from './pageTexts';
import { CiStateIcon } from './stateIcons';

interface CiSectionProps {
  readonly provider: HostingProvider;
  readonly changeRequest: ChangeRequest;
  readonly facts: PullFacts;
  /** `undefined`: the host does not give them. */
  readonly checks: readonly ChangeRequestCheck[] | 'loading' | undefined;
  /** How long something has been running is not known then. */
  readonly isOld: boolean;
  readonly className?: string;
}

/** Whether there is a result of CI to speak about; without one Merge has the whole width. */
export const hasCiSection = (
  { ci }: Pick<ChangeRequest, 'ci'>,
  { awaitedCi }: Pick<PullFacts, 'awaitedCi'>,
): boolean => (awaitedCi ? awaitedCi.isOfCi || awaitedCi.earlier !== undefined : ci !== undefined);

/** The result of CI and which commit it is about; after a push, that the new one is still to come. */
export function CiSection({
  provider,
  changeRequest: { ci, state, headCommit },
  facts: { awaitedCi },
  checks,
  isOld,
  className,
}: CiSectionProps) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const section = (icon: ReactNode, title: string, count: string | undefined, body: ReactNode) => (
    <Section marker="ci" icon={icon} title={title} count={count} className={className}>
      <div className="grid min-w-0 gap-2 pb-1" data-ci-result={ci?.result ?? 'unknown'}>
        {body}
      </div>
    </Section>
  );

  if (awaitedCi) {
    const { isOfCi, text, earlier } = awaitedCi;

    return isOfCi
      ? section(
          <Spinner size="sm" />,
          say(text),
          undefined,
          earlier ? <Note>{say(earlier)}</Note> : null,
        )
      : section(<CiStateIcon state="none" />, say(earlier ?? text), undefined, null);
  }

  if (!ci) {
    return null;
  }

  const isRunning = ci.result === 'running';
  const counts =
    ci.total > 0 && ci.result !== 'not-started'
      ? t(ci.required ? 'git.changeRequests.requiredChecks' : 'git.changeRequests.checks', {
          passed: ci.passed,
          count: ci.total,
        })
      : undefined;
  const took =
    state !== 'open' || ci.seconds === undefined || ci.result === 'waiting' || (isRunning && isOld)
      ? undefined
      : duration(ci.seconds, i18n.language);
  const time = took && isRunning ? t('git.changeRequests.runningFor', { duration: took }) : took;
  const parts = resultParts(ci, checks === 'loading' ? undefined : checks);

  return section(
    // A spinner says that it is followed, and it is not.
    <CiStateIcon state={isRunning && isOld ? 'not-started' : ci.result} />,
    say(ciResult(ci.result)),
    counts && [counts, time].filter(Boolean).join(' · '),
    <>
      {!counts ? null : parts ? (
        <ProgressDistribution parts={parts} aria-label={counts} />
      ) : checks === 'loading' ? (
        // Keeps the place of the bar.
        <Skeleton className="h-1.5" />
      ) : null}
      {headCommit && ci.result !== 'none' ? (
        <Note>
          <CommitText
            text={commitText(headCommit, { isNewest: state === 'open' && !isOld, provider })}
          />
        </Note>
      ) : null}
    </>,
  );
}
