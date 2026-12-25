import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionArtifact } from '@nevo/specflow-contracts/sessions';
import { isApiError } from '../../../../api';
import type { SessionArtifactsApi } from './api';
import { ArtifactsPanelProvider } from './artifactsPanel';

/** The artifacts of the open Session, for its answers, its panel and its Delete dialog. */
export interface SessionArtifacts {
  readonly sessionId: string;
  readonly owner: string;
  readonly api: SessionArtifactsApi;
  /** Newest first; absent until the first read, and after a failed one. */
  readonly items: readonly SessionArtifact[] | undefined;
  /** The last read failed and none succeeded yet; it holds while Retry reads again. */
  readonly failed: boolean;
  readonly reading: boolean;
  readonly retry: () => void;
}

const SessionArtifactsContext = createContext<SessionArtifacts | undefined>(undefined);

/** `undefined` outside a Session, or where the application serves no artifacts. */
export function useSessionArtifacts(): SessionArtifacts | undefined {
  return useContext(SessionArtifactsContext);
}

/**
 * Around the whole workspace of a Session, because a panel tab is rendered by the workspace. The
 * list is read once the conversation is there (`ready`) and again on every `subscribe` signal of
 * its stream, so nothing published between the two is missed and nothing polls.
 */
export function SessionArtifactsProvider({
  sessionId,
  owner,
  api,
  ready,
  subscribe,
  children,
}: {
  sessionId: string;
  owner: string;
  api: SessionArtifactsApi | undefined;
  ready: boolean;
  subscribe: (listener: () => void) => () => void;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ['session-artifacts', owner, sessionId], [owner, sessionId]);
  const { data, errorUpdateCount, isFetching, refetch } = useQuery({
    queryKey,
    queryFn: ({ signal }) => api!.list(sessionId, signal),
    enabled: !!api && ready,
  });
  useEffect(
    () => subscribe(() => void queryClient.invalidateQueries({ queryKey })),
    [subscribe, queryClient, queryKey],
  );
  const value = useMemo<SessionArtifacts | undefined>(
    () =>
      api && {
        sessionId,
        owner,
        api,
        items: data?.items,
        failed: !data && errorUpdateCount > 0,
        reading: isFetching,
        retry: () => void refetch(),
      },
    [api, sessionId, owner, data, errorUpdateCount, isFetching, refetch],
  );

  return (
    <SessionArtifactsContext.Provider value={value}>
      <ArtifactsPanelProvider key={sessionId}>{children}</ArtifactsPanelProvider>
    </SessionArtifactsContext.Provider>
  );
}

/** One version with its text. A version never changes, so it is read once. */
export function useArtifactVersion(artifactId: string | undefined, version: number) {
  const artifacts = useSessionArtifacts();

  return useQuery({
    queryKey: ['session-artifact', artifacts?.owner, artifacts?.sessionId, artifactId, version],
    queryFn: ({ signal }) =>
      artifacts!.api.version(artifacts!.sessionId, artifactId!, version, signal),
    enabled: !!artifacts && !!artifactId,
    staleTime: Infinity,
  });
}

/** Missing and not allowed are one answer to the reader; any other failure can be tried again. */
export const isArtifactUnavailable = (error: unknown) =>
  isApiError(error) && (error.kind === 'not-found' || error.kind === 'forbidden');

/** The newest version known now: the list follows the stream, a read may be older. */
export function useLatestVersion(artifactId: string | undefined, known: number): number {
  const listed = useSessionArtifacts()?.items?.find((item) => item.artifactId === artifactId);

  return Math.max(known, listed?.version ?? 0);
}
