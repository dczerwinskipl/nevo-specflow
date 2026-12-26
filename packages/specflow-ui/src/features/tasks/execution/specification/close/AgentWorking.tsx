import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../../shared/actions';
import { useAppServices } from '../../../../../app/useAppServices';
import type { SessionSummary } from '../../../../specs/read-model';
import { useOpenSession } from '../../agent/useOpenSession';
import { usePolling } from '../../agent/usePolling';
import { Fact } from './Fact';

/** A Session of the Specification, to name the one that works and to see it end. */
export type SpecificationSession = Pick<SessionSummary, 'id' | 'title' | 'navigationStatus'>;

/** Links to Sessions by their titles; nothing without an id or without a router. */
export function SessionLinks({
  ids,
  sessions,
  onLeave,
}: {
  readonly ids: readonly string[];
  readonly sessions: readonly SpecificationSession[];
  readonly onLeave?: () => void;
}) {
  const { t } = useTranslation();
  const openSession = useOpenSession();
  if (!openSession || ids.length === 0) {
    return null;
  }

  return (
    <span className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-body-sm">
      {ids.map((id) => (
        <TextAction
          key={id}
          onClick={() => {
            onLeave?.();
            openSession(id);
          }}
        >
          {sessions.find((session) => session.id === id)?.title ??
            t('workflowExecution.nowGrammar.openSession')}
        </TextAction>
      ))}
    </span>
  );
}

/**
 * An agent works in a checkout the Close needs, and `onFinished` once it does not: then the dialog
 * checks again, and never starts the Close. The Overview behind the dialog reads its Sessions every
 * 10 s; a Session it shows as working is followed there. Any other one (of another Specification, of
 * an archived one, or not named) is followed through the occupancy of the worktree, a read of the
 * Runtime's own records without Git.
 */
export function AgentWorking({
  specId,
  sessionIds,
  sessions,
  overviewRefreshes,
  onlyWorktree,
  onLeave,
  onFinished,
}: {
  readonly specId: string;
  /** Those the refusal names. */
  readonly sessionIds: readonly string[];
  readonly sessions: readonly SpecificationSession[];
  /** An archived Specification's Overview does not. */
  readonly overviewRefreshes: boolean;
  /** The agent is in the worktree whose occupancy is read; else it may be in another checkout. */
  readonly onlyWorktree: boolean;
  readonly onLeave: () => void;
  readonly onFinished: () => void;
}) {
  const { t } = useTranslation();
  const { workflowExecutionApi } = useAppServices();
  const [found, setFound] = useState<readonly string[]>([]);
  const wasFollowed = useRef(false);
  const wasBusy = useRef(false);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  const ids = sessionIds.length > 0 ? sessionIds : found;
  const followed =
    overviewRefreshes &&
    sessionIds.length > 0 &&
    sessionIds.every(
      (id) => sessions.find((session) => session.id === id)?.navigationStatus === 'active',
    );

  useEffect(() => {
    if (wasFollowed.current && !followed) {
      finished.current();
    }

    wasFollowed.current = followed;
  }, [followed]);

  usePolling(!followed, async () => {
    // A read that fails says nothing; the next one tells.
    const occupancy = await workflowExecutionApi.closeOccupancy(specId).catch(() => undefined);
    if (!occupancy) {
      return;
    }

    if (occupancy.blockers.length > 0) {
      wasBusy.current = true;
      setFound(occupancy.blockers.flatMap(({ subjectIds }) => subjectIds));
    } else if (onlyWorktree || wasBusy.current) {
      finished.current();
    }
  });

  return (
    <Fact
      tone="attention"
      title={t('workflowExecution.close.agent.title')}
      detail={t('workflowExecution.close.agent.line')}
    >
      {ids.length > 0 ? (
        <SessionLinks ids={ids} sessions={sessions} onLeave={onLeave} />
      ) : undefined}
    </Fact>
  );
}
