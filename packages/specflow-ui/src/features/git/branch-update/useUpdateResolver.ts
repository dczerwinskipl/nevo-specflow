import { useEffect, useState } from 'react';
import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { agentDisplayName, agentNameParts } from '../../../shared/agents/agentDisplayName';
import { newId } from '../../../shared/ids/newId';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { outcomeCause, useAgentCatalogue } from '../../sessions';
import type { OpenOperation } from './branchUpdateView';
import type { ResolverSessionOption } from './ResolveWithAgentDialog';
import type { ResolverView } from './statusView';

/** How long Stop agent waits for the Turn to end before it says it could not confirm the stop. */
const STOP_CONFIRM_MS = 30_000;

export interface UpdateResolver {
  readonly view: ResolverView | undefined;
  readonly sessionId: string | undefined;
  readonly stop: 'stopping' | 'failed' | undefined;
  readonly isStoppedByOwner: boolean;
  /** Why the agent's Turn ended without completing. */
  readonly agentStopped: string | undefined;
  readonly onStop: () => void;
  /** An agent starts again, or another merge: how the last one was stopped is over. */
  readonly forget: () => void;
}

/** The agent that resolves a stopped merge: who it is, how its Turn ended, and stopping it. */
export function useUpdateResolver(
  specId: string,
  {
    operation,
    isMerging,
    readiness,
    sessions,
    readAgain,
  }: {
    readonly operation: OpenOperation | undefined;
    readonly isMerging: boolean;
    readonly readiness: ContinueReadiness | undefined;
    readonly sessions: readonly ResolverSessionOption[];
    readonly readAgain: () => Promise<unknown>;
  },
): UpdateResolver {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const { managedSessionsApi } = useAppServices();
  const catalogue = useAgentCatalogue(specId);
  const [stop, setStop] = useState<'stopping' | 'failed' | undefined>(undefined);
  const [stoppedFor, setStoppedFor] = useState<string | undefined>(undefined);
  const operationId = operation?.operationId;
  const resolver = operation?.resolvers.at(-1);
  const agent = resolver?.agents.at(-1);
  const hasTurnEnded = readiness !== undefined && !readiness.turnRunning;

  // Confirmed once the Turn no longer runs.
  if (stop !== undefined && hasTurnEnded) {
    setStop(undefined);
    setStoppedFor(operationId);
  }

  // Counted from the request, not from each read of the status that still shows the Turn.
  useEffect(() => {
    if (stop !== 'stopping') {
      return undefined;
    }

    const timer = setTimeout(() => setStop('failed'), STOP_CONFIRM_MS);

    return () => clearTimeout(timer);
  }, [stop]);

  // How the resolver's last Turn on this update ended (the Turn recorded at its admission), from its
  // Session: read once the Turn no longer runs. A later Turn of the Session is not this one.
  const { sessionId, turnId } = resolver ?? {};
  const session = useQuery({
    queryKey: [
      'git',
      'branch-update',
      specId,
      'resolver-outcome',
      sessionId ?? '',
      turnId ?? '',
      readiness?.reviewFingerprint ?? '',
    ],
    queryFn: ({ signal }) => managedSessionsApi.snapshot(sessionId!, signal),
    enabled:
      isMerging &&
      sessionId !== undefined &&
      turnId !== undefined &&
      hasTurnEnded &&
      stoppedFor !== operationId,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const outcome = session.data?.entries
    .filter((entry) => entry.kind === 'outcome' && entry.turnId === turnId)
    .at(-1);
  const how = outcome?.text.text;
  const provider = agent
    ? agentNameParts({ provider: agent.provider, catalogue }).provider
    : undefined;

  return {
    view: resolver && {
      sessionId: resolver.sessionId,
      sessionTitle:
        sessions.find(({ id }) => id === resolver.sessionId)?.title ??
        resolver.sessionId.slice(0, 8),
      agent: agent
        ? agentDisplayName({ provider: agent.provider, model: agent.model, catalogue })
        : undefined,
    },
    sessionId,
    stop,
    isStoppedByOwner: operationId !== undefined && stoppedFor === operationId,
    agentStopped:
      how === 'failed' || how === 'interrupted'
        ? outcomeCause(how, outcome?.error, [], t, {
            locale: i18n.language,
            now,
            ...(provider ? { provider } : {}),
          })
        : undefined,
    onStop: () => {
      if (!sessionId) {
        return;
      }

      setStop('stopping');
      void managedSessionsApi
        .snapshot(sessionId)
        .then(({ activeTurn }) =>
          activeTurn ? managedSessionsApi.cancel(sessionId, activeTurn.turnId, newId()) : undefined,
        )
        .then(readAgain)
        .catch(() => setStop('failed'));
    },
    forget: () => {
      setStop(undefined);
      setStoppedFor(undefined);
    },
  };
}
