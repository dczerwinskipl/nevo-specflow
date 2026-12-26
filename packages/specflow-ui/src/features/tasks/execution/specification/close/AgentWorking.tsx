import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import { TextAction } from '../../../../../shared/actions';
import { useAppServices } from '../../../../../app/useAppServices';
import type { SessionSummary } from '../../../../specs/read-model';
import { useOpenSession } from '../../agent/useOpenSession';
import { usePolling } from '../../agent/usePolling';
import { Row, Rows } from './Row';

/** A Session of the Specification, to name the one that works and to see it end. */
export type SpecificationSession = Pick<SessionSummary, 'id' | 'title' | 'navigationStatus'>;

/** On the Overview, links to Sessions by their titles; nothing without an id or without a router. */
export function SessionLinks({
  ids,
  sessions,
}: {
  readonly ids: readonly string[];
  readonly sessions: readonly SpecificationSession[];
}) {
  const { t } = useTranslation();
  const openSession = useOpenSession();
  if (!openSession || ids.length === 0) {
    return null;
  }

  return (
    <span className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-body-sm">
      {ids.map((id) => (
        <TextAction key={id} onClick={() => openSession(id)}>
          {sessions.find((session) => session.id === id)?.title ??
            t('workflowExecution.nowGrammar.openSession')}
        </TextAction>
      ))}
    </span>
  );
}

/**
 * Whether the Overview's Sessions show all of `ids` working. `onEnd` once they did and no longer do;
 * not when `ids` are gone.
 */
export function useSessionsEnd(
  ids: readonly string[],
  sessions: readonly SpecificationSession[],
  onEnd: () => void,
): boolean {
  const named = ids.length > 0;
  const working =
    named &&
    ids.every((id) => sessions.find((session) => session.id === id)?.navigationStatus === 'active');
  const wasWorking = useRef(false);
  const ended = useRef(onEnd);
  ended.current = onEnd;
  useEffect(() => {
    if (named && wasWorking.current && !working) {
      ended.current();
    }

    wasWorking.current = working;
  }, [named, working]);

  return working;
}

const NONE: readonly string[] = [];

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
  const openSession = useOpenSession();
  const [found, setFound] = useState<readonly string[]>([]);
  const wasBusy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  const ids = sessionIds.length > 0 ? sessionIds : found;
  const followed = useSessionsEnd(overviewRefreshes ? sessionIds : NONE, sessions, onFinished);

  usePolling(!followed, async () => {
    // A read that fails says nothing; the next one tells.
    const occupancy = await workflowExecutionApi.closeOccupancy(specId).catch(() => undefined);
    // An answer that comes after the dialog went on must not reset a Close that has started.
    if (!occupancy || !mounted.current) {
      return;
    }

    if (occupancy.blockers.length > 0) {
      wasBusy.current = true;
      setFound(occupancy.blockers.flatMap(({ subjectIds }) => subjectIds));
    } else if (onlyWorktree || wasBusy.current) {
      onFinished();
    }
  });

  return (
    <div className="grid min-w-0 gap-4">
      <InlineNote tone="attention" title={t('workflowExecution.close.agent.title')}>
        {t('workflowExecution.close.agent.line')}
      </InlineNote>
      {openSession && ids.length > 0 ? (
        <Rows>
          {ids.map((id) => (
            <Row
              key={id}
              name={
                sessions.find((session) => session.id === id)?.title ??
                t('workflowExecution.close.agent.session')
              }
              action={{
                label: t('workflowExecution.nowGrammar.openSession'),
                onSelect: () => {
                  onLeave();
                  openSession(id);
                },
              }}
            />
          ))}
        </Rows>
      ) : null}
    </div>
  );
}
