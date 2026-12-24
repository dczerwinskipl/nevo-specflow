import { createElement, useCallback, useMemo, useReducer, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateSession,
  ProviderDescriptor,
  SessionAssociationRead,
} from '@nevo/specflow-contracts/sessions';
import { agentUnavailable, type ManagedSessionsApi } from '../../managed/api';
import type { SessionAssociationsApi } from '../../associations/api';
import { invalidateSpecificationSessions } from '../../associations/queries';
import { createSessionRequest } from '../../managed/creation/request';
import type { ContextFact, ContextSpecification } from '../../managed/context/sessionContextTypes';
import { startCatalogueFromProviders } from '../catalogue/fromProviderDescriptors';
import { holdRefetchInterval, useHoldEnd } from '../catalogue/useHoldEnd';
import { providerDefaultEffort, type AgentChoice } from '../choice/agentChoice';
import { chosenSessionName, type SessionNameChoice } from '../choice/sessionName';
import type { SentStart } from '../handoff/startedSession';
import { AgentUnavailableNotice } from '../form/AgentUnavailableNotice';
import { UnreadableSavedStart } from '../form/UnreadableSavedStart';
import type { SessionStartSource } from './sessionStartSource';

function browserSessionStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

/**
 * What the managed Runtime's create (`POST /api/specs/:specId/sessions`) is sent for a start: the
 * provider, the optional model and effort, the chosen work mode (a provider's own mode carries its
 * engine safety mode and its id) and the own name when there is one.
 */
export function createSessionBody(
  provider: ProviderDescriptor | undefined,
  choice: AgentChoice,
  name: SessionNameChoice,
): Omit<CreateSession, 'requestId'> {
  const native = provider?.providerModes?.find((mode) => mode.modeId === choice.mode);
  const title = chosenSessionName(name);

  return {
    providerId: choice.providerId,
    ...(choice.modelId ? { modelId: choice.modelId } : {}),
    ...(choice.effort !== providerDefaultEffort ? { effort: choice.effort } : {}),
    mode:
      native?.mode ??
      (choice.mode === 'unrestricted'
        ? 'unrestricted'
        : choice.mode === 'workspace-write'
          ? 'workspace-write'
          : 'read-only'),
    ...(native ? { providerModeId: native.modeId } : {}),
    ...(title ? { title } : {}),
  };
}

/** What a create body carried, for the handoff to the Session it opens. */
export function sentStartOf(body: Omit<CreateSession, 'requestId'>): SentStart {
  return {
    providerId: body.providerId,
    ...(body.modelId ? { modelId: body.modelId } : {}),
    ...(body.effort ? { effort: body.effort } : {}),
    modeId: body.providerModeId ?? body.mode,
    ...(body.title ? { title: body.title } : {}),
  };
}

/** The Specification a project-mode New Session starts in. */
export interface ManagedStartSpecification {
  specId: string;
  /** Its identity as Context shows it (the pinned Specification). */
  fact: ContextFact<ContextSpecification>;
  /** The Tasks the Session is created with (`taskIds`), when started from a Task's Sessions. */
  taskIds?: readonly string[];
}

/**
 * The association a Session started in a Specification has, from the composed create's answer and
 * the pinned Specification: what the association read returns for it until anything changes. Only
 * a Specification Context already shows can stand in for the read; otherwise the read alone tells.
 */
export function startedAssociation(
  sessionId: string,
  association: { specId: string; taskIds: string[] },
  specification: ContextFact<ContextSpecification>,
): SessionAssociationRead | undefined {
  if (specification.status !== 'ready' || association.taskIds.length > 0) {
    return undefined;
  }

  const { key, title, collection } = specification.value;

  return {
    sessionId,
    association: {
      kind: 'specification',
      specification: {
        state: 'available',
        value: {
          specId: association.specId,
          ...(key ? { key } : {}),
          title,
          collection: collection ?? 'current',
        },
      },
      tasks: [],
    },
  };
}

/**
 * The start source of a Specification's New Session in a project Runtime
 * (`/specs/$specId/sessions/new`): the Specification's provider catalogue
 * (`GET /api/session-providers?specId=`) and the
 * composed create `POST /api/specs/:specId/sessions` with request retention. The request is
 * persisted before it is sent and kept until it is acknowledged, so a lost response is retried as
 * the same request — also after a reload, and even when the provider has meanwhile become
 * unavailable (`pending`).
 */
export function useManagedStartSource(
  owner: string,
  api: ManagedSessionsApi,
  associations: SessionAssociationsApi,
  specification: ManagedStartSpecification,
): SessionStartSource {
  const { specId, fact, taskIds } = specification;
  const queryClient = useQueryClient();
  const retained = useMemo(
    () => createSessionRequest(owner, browserSessionStorage(), specId),
    [owner, specId],
  );
  // `retained` keeps its pending request outside React: a send settling re-reads it.
  const [, reread] = useReducer((count: number) => count + 1, 0);
  // Read for this Specification: whoever may start a Session in it may choose its agent.
  // "Check again" asks the Runtime to discover every provider again; other reads use its cache.
  const recheckNext = useRef(false);
  const providers = useQuery({
    queryKey: ['managed-session-providers', owner, { specId }],
    queryFn: ({ signal }) => {
      const recheck = recheckNext.current;
      recheckNext.current = false;

      return api.providers({ specId, ...(recheck ? { recheck: 'true' as const } : {}) }, signal);
    },
    refetchInterval: ({ state }) => holdRefetchInterval(state.data?.items),
  });
  const items = providers.data?.items;
  useHoldEnd(items, providers.refetch);
  const catalogue = useMemo(
    () => (items ? startCatalogueFromProviders(items) : undefined),
    [items],
  );
  // The same start's account limits, read by the picker while it is shown.
  const limits = useMemo(
    () => ({
      queryKey: [{ specId }],
      read: (signal?: AbortSignal) => api.providerLimits({ specId }, signal),
    }),
    [api, specId],
  );
  // Only a read the user asked for ("Check again") is shown as running; a background refetch is not.
  const [rechecks, setRechecks] = useState(0);
  const { refetch } = providers;
  const refresh = useCallback(() => {
    recheckNext.current = true;
    setRechecks((count) => count + 1);
    void refetch().finally(() => setRechecks((count) => count - 1));
  }, [refetch]);
  const discard = useCallback(() => {
    retained.discard();
    reread();
  }, [retained]);

  // The agent the Runtime refused to start because it is not available now.
  const [refused, setRefused] = useState<{ providerId: string; at: number }>();
  const dismissFailure = useCallback(() => setRefused(undefined), []);

  const start = useCallback(
    async (choice: AgentChoice, name: SessionNameChoice) => {
      const kept = retained.pending();
      // A retained request is resent verbatim: the choices made since do not change what was sent.
      const body = kept
        ? (({ requestId: _requestId, ...rest }) => rest)(kept)
        : createSessionBody(
            items?.find((item) => item.providerId === choice.providerId),
            choice,
            name,
          );
      setRefused(undefined);
      try {
        const created = await retained.send(body, (request) =>
          associations.createInSpecification(specId, {
            ...request,
            ...(taskIds && taskIds.length > 0 ? { taskIds: [...taskIds] } : {}),
          }),
        );
        const association = startedAssociation(created.sessionId, created.association, fact);
        // Refresh-on-action: the workspace `revision` does not cover Sessions.
        void invalidateSpecificationSessions(queryClient, created.association.specId);

        return {
          sessionId: created.sessionId,
          sent: sentStartOf(body),
          ...(association ? { association } : {}),
        };
      } catch (error) {
        if (agentUnavailable(error)) {
          // The catalogue on screen is older than the refusal: read it, so the card says so too.
          setRefused({ providerId: body.providerId, at: Date.now() });
          void refetch();
        }

        throw error;
      } finally {
        reread();
      }
    },
    [associations, items, retained, specId, fact, taskIds, queryClient, refetch],
  );

  // An unreadable retained request is never dropped silently: the user discards it explicitly.
  const unreadable =
    retained.state() === 'unreadable'
      ? createElement(UnreadableSavedStart, { onDiscard: discard })
      : null;
  // The refusal holds until a later catalogue says otherwise. With no agent left to choose, the
  // form's own "No agent is available" is the whole answer.
  const known = catalogue?.providers;
  const answered = refused !== undefined && providers.dataUpdatedAt >= refused.at;
  const agentRefused =
    refused !== undefined &&
    known?.some((provider) => provider.available) === true &&
    !(answered && known.some(({ id, available }) => id === refused.providerId && available));
  const notice = unreadable ?? (agentRefused ? createElement(AgentUnavailableNotice) : null);

  return {
    owner,
    specification: fact,
    catalogue: catalogue
      ? {
          status: 'ready',
          catalogue,
          configurationUnavailable: providers.isError,
          refresh,
          refreshing: rechecks > 0,
          limits,
        }
      : providers.isPending
        ? { status: 'loading' }
        : { status: 'error', refresh },
    start,
    dismissFailure,
    // In the form when there is one, else beside the error that stands in for it.
    ...(notice ? (catalogue ? { notice } : { extras: notice }) : {}),
    ...(retained.pending() ? { pending: { kind: 'retry' as const, checking: false } } : {}),
  };
}
