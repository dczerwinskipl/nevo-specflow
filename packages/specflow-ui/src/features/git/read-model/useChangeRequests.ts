import {
  useQuery,
  useQueryClient,
  type Query,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type {
  ChangeRequest,
  ChangeRequestCreationStage,
  ChangeRequestDetails,
  ChangeRequestOverview,
  HostingFailure,
  NewChangeRequest,
  ProjectChangeRequests,
  SpecChangeRequests,
  SquashMessage,
} from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import {
  invalidateSpecificationWorkspace,
  specificationKeys,
  type SpecificationWorkspaceData,
} from '../../specs/read-model';
import {
  detailsActivity,
  FOLLOW_MS,
  listActivity,
  nextRefresh,
  OVERVIEW_FOLLOW_MS,
  overviewActivity,
  projectActivity,
  type CiActivity,
} from './changeRequestRefresh';
import { isNamed, refKey, type BranchRef } from './branchRef';
import { changeRequestKeys, projectRepositoryKeys } from './keys';
import { readAfterOperation } from './ownOperation';
import { readCheckoutAndHostAgain } from './readAgain';

const PUSHED_AT = ['git', 'pushed-at'] as const;
const pushedAtKey = (ref: BranchRef) => [...PUSHED_AT, refKey(ref)] as const;

/**
 * The branch was pushed just now: new checks are expected, so they are read again and followed. The
 * list is read with the branch (`readCheckoutAgain`).
 */
export function followBranchPush(queryClient: QueryClient, ref: BranchRef): void {
  queryClient.setQueryData(pushedAtKey(ref), Date.now());
  void queryClient.invalidateQueries({ queryKey: changeRequestKeys.allDetails(ref) });
}

/** The one created here that no read of the list has followed yet. */
const createdKey = (ref: BranchRef) => ['git', 'created-change-request', refKey(ref)] as const;

/** `list` with the one created here, when the host does not list it yet. */
function withCreated(
  list: SpecChangeRequests,
  created: ChangeRequest | undefined,
): SpecChangeRequests {
  if (
    !created ||
    list.status !== 'available' ||
    list.changeRequests.some(({ number }) => number === created.number)
  ) {
    return list;
  }

  const { create: _create, ...rest } = list;

  return { ...rest, changeRequests: [created, ...list.changeRequests] };
}

/**
 * One was created just now. It stands in the list at once, as it was created, and in the next read of
 * the list too: the host can need a moment until it lists it. Its checks are expected.
 */
export function followCreated(
  queryClient: QueryClient,
  ref: BranchRef,
  created: ChangeRequest,
  /** The commit that was pushed for it. */
  pushed: string | undefined,
): void {
  queryClient.setQueryData(pushedAtKey(ref), Date.now());
  queryClient.setQueryData(createdKey(ref), created);
  queryClient.setQueryData<SpecChangeRequests>(
    changeRequestKeys.list(ref),
    (list) => list && withCreated(list, created),
  );
  readAfterOperation(
    queryClient,
    ref,
    () => readCheckoutAndHostAgain(queryClient, ref),
    pushed === undefined ? undefined : 'push',
    pushed,
  );
}

type Answer =
  SpecChangeRequests | ChangeRequestDetails | ChangeRequestOverview | ProjectChangeRequests;

/** Remembers since when each read has been waiting for a check: no answer says it. */
function createWaitingClock() {
  let started: { readonly read: string; readonly at: number } | undefined;

  return (read: string, activity: CiActivity, now: number): number | undefined => {
    started =
      activity !== 'pending' ? undefined : started?.read === read ? started : { read, at: now };

    return started?.at;
  };
}

function useFollowing<T extends Answer>(
  activityOf: (answer: T) => CiActivity,
  {
    pushedAt,
    pause,
    awaited,
  }: {
    /** Of the branch, or of all of them: after a push new checks are expected. */
    readonly pushedAt?: QueryKey;
    readonly pause?: number;
    readonly awaited?: (answer: T | undefined, readAt: number) => boolean;
  },
) {
  const queryClient = useQueryClient();
  const [waitingSince] = useState(createWaitingClock);

  return ({
    queryHash,
    state: { data, dataUpdatedAt },
  }: Query<T, Error, T, QueryKey>): number | false => {
    if (!data) {
      return awaited?.(undefined, 0) ? (pause ?? FOLLOW_MS) : false;
    }

    if (data.status === 'unavailable') {
      return false;
    }

    const now = Date.now();
    const activity = activityOf(data);
    const since = [
      waitingSince(queryHash, activity, now),
      ...(pushedAt === undefined
        ? []
        : queryClient.getQueriesData<number>({ queryKey: pushedAt }).map(([, at]) => at)),
    ].filter((at) => at !== undefined);

    return nextRefresh({
      activity,
      failure: data.failure,
      waitingSince: since.length > 0 ? Math.max(...since) : undefined,
      now,
      ...(awaited === undefined ? {} : { awaited: awaited(data, dataUpdatedAt) }),
      ...(pause === undefined ? {} : { pause }),
    });
  };
}

const isWithheldByClosing = (list: SpecChangeRequests | undefined): boolean =>
  list?.status === 'available' && list.can.withheld === 'closing';

/**
 * The list is the first to tell of a closing that somebody started elsewhere: the workspace, which
 * has the closing itself, is read again. Once, when the list begins to say it, whatever comes of it.
 */
function followClosing(client: QueryClient, ref: BranchRef, list: SpecChangeRequests): void {
  if (
    isNamed(ref) ||
    !isWithheldByClosing(list) ||
    isWithheldByClosing(client.getQueryData(changeRequestKeys.list(ref))) ||
    client.getQueryData<SpecificationWorkspaceData>(specificationKeys.detail(ref))?.closing
  ) {
    return;
  }

  void invalidateSpecificationWorkspace(client, ref);
}

export interface UseChangeRequestsOptions {
  readonly enabled?: boolean;
  /** Reads again while checks run: a screen that shows their result. */
  readonly follow?: boolean;
}

/** The pull requests of the branch, newest first. */
export function useChangeRequests(
  ref: BranchRef,
  { enabled = true, follow = false }: UseChangeRequestsOptions = {},
) {
  const { changeRequestsApi } = useAppServices();
  const following = useFollowing<SpecChangeRequests>(listActivity, { pushedAt: pushedAtKey(ref) });

  return useQuery<SpecChangeRequests, Error, SpecChangeRequests, QueryKey>({
    queryKey: changeRequestKeys.list(ref),
    queryFn: async ({ signal, client }) => {
      const list = await changeRequestsApi.list(ref, signal);
      const created = client.getQueryData<ChangeRequest>(createdKey(ref));
      client.removeQueries({ queryKey: createdKey(ref) });
      followClosing(client, ref, list);

      return withCreated(list, created);
    },
    enabled,
    staleTime: FOLLOW_MS,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: follow ? following : false,
  });
}

/** The current pull request of each active Specification: one read for the whole list. */
export function useListedChangeRequests({ enabled }: { readonly enabled: boolean }) {
  const { changeRequestsApi } = useAppServices();
  const following = useFollowing<ChangeRequestOverview>(overviewActivity, {
    pause: OVERVIEW_FOLLOW_MS,
  });

  return useQuery<ChangeRequestOverview, Error, ChangeRequestOverview, QueryKey>({
    queryKey: changeRequestKeys.listed,
    queryFn: ({ signal }) => changeRequestsApi.current(signal),
    enabled,
    staleTime: OVERVIEW_FOLLOW_MS,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: following,
  });
}

/** The open pull requests of the project, and CI of its integration branch: one read for all. */
export function useProjectChangeRequests({
  isIntegrationRunning,
}: {
  /** Whether the page shows a check that runs on the integration branch. */
  readonly isIntegrationRunning: (answer: ProjectChangeRequests) => boolean;
}) {
  const { projectRepositoryApi } = useAppServices();
  const following = useFollowing<ProjectChangeRequests>(
    (answer) => projectActivity(answer, isIntegrationRunning(answer)),
    { pushedAt: PUSHED_AT, pause: OVERVIEW_FOLLOW_MS },
  );

  return useQuery<ProjectChangeRequests, Error, ProjectChangeRequests, QueryKey>({
    queryKey: projectRepositoryKeys.changeRequests,
    queryFn: ({ signal }) => projectRepositoryApi.changeRequests(signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: following,
  });
}

/** What the list of Specifications read about one, if it did; `null`: its branch has none. */
export function useKnownChangeRequest(specId: string) {
  const answer = useQueryClient().getQueryData<ChangeRequestOverview>(changeRequestKeys.listed);
  if (answer?.status !== 'available' || answer.failure || !answer.readAt) {
    return undefined;
  }

  const known = answer.specifications.find((one) => one.specId === specId);

  return known
    ? {
        provider: answer.provider,
        changeRequest: known.changeRequest,
        integration: known.integration,
      }
    : null;
}

/** What a new one starts with; read again only on request, as the user edits it. */
export function useNewChangeRequest(ref: BranchRef, { enabled }: { readonly enabled: boolean }) {
  const { changeRequestsApi } = useAppServices();

  return useQuery<NewChangeRequest>({
    queryKey: changeRequestKeys.form(ref),
    queryFn: ({ signal }) => changeRequestsApi.form(ref, signal),
    enabled,
    // Each opening of the dialog reads it.
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** How often the stage is read while the request that creates one is in flight. */
const CREATION_REFRESH_MS = 1_000;

export type KnownCreationStage = Exclude<ChangeRequestCreationStage, 'unknown'>;
const CREATION_STAGES: readonly KnownCreationStage[] = ['checking', 'pushing', 'creating'];

/** How long the first step may stand before the Runtime told any. */
const CREATION_SILENT_MS = 3_000;

/** The last stage the reads of the creation `operationId` told; `undefined`: none did. */
export const creationStageRead = (
  queryClient: QueryClient,
  ref: BranchRef,
  operationId: string,
): KnownCreationStage | undefined =>
  queryClient.getQueryData<KnownCreationStage | null>(
    changeRequestKeys.creation(ref, operationId),
  ) ?? undefined;

/**
 * What the creation `operationId` does, read every second while its request is in flight (`active`)
 * and the tab is visible. It never goes back: the Runtime does not know a creation that has not
 * reached it yet or that has just ended, and a read can fail, so the last stage it told stands. Every
 * creation starts with a check, so that is the stage at first; when no read has told one for three
 * seconds it is `undefined`, until one does. Only the answer of the request says how it ended.
 */
export function useCreationStage(
  ref: BranchRef,
  operationId: string | undefined,
  active: boolean,
): KnownCreationStage | undefined {
  const { changeRequestsApi } = useAppServices();
  const [silent, setSilent] = useState<string>();
  useEffect(() => {
    if (!active) {
      return undefined;
    }

    const timer = setTimeout(() => setSilent(operationId), CREATION_SILENT_MS);

    return () => clearTimeout(timer);
  }, [active, operationId]);
  const { data } = useQuery<KnownCreationStage | null>({
    queryKey: changeRequestKeys.creation(ref, operationId ?? ''),
    queryFn: async ({ client, signal }) => {
      const read = await changeRequestsApi
        .creationStage(ref, operationId!, signal)
        .catch(() => undefined);
      const last = creationStageRead(client, ref, operationId!);

      return CREATION_STAGES.findLast((stage) => stage === last || stage === read?.stage) ?? null;
    },
    enabled: active && operationId !== undefined,
    retry: false,
    refetchInterval: active ? CREATION_REFRESH_MS : false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });

  return data ?? (silent !== undefined && silent === operationId ? undefined : 'checking');
}

/** What a squash commit says, as it was read and shown. */
export type SquashText = NonNullable<Extract<SquashMessage, { status: 'available' }>['message']>;

/**
 * The text of a squash commit, for the dialog that asks for the merge: read once for each `opening`,
 * and then only on request, as the user confirms what it shows. For a text of other commits the pull
 * request is read again, then its text. A read nobody waits for any more is cancelled.
 */
export function useSquashMessage(
  ref: BranchRef,
  number: number,
  {
    opening,
    enabled,
    isUsable,
    renew,
  }: {
    readonly opening: number;
    readonly enabled: boolean;
    /** Whether the text is of the commits that are to be merged. */
    readonly isUsable: (text: SquashText) => boolean;
    /** Reads the pull request again. Answers why the host did not say; no Runtime: rejects. */
    readonly renew: (signal: AbortSignal) => Promise<HostingFailure | undefined>;
  },
) {
  const { changeRequestsApi } = useAppServices();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) {
      void queryClient.cancelQueries({
        queryKey: changeRequestKeys.squashMessage(ref, number, opening),
      });
    }
  }, [enabled, queryClient, ref, number, opening]);

  return useQuery<SquashMessage>({
    queryKey: changeRequestKeys.squashMessage(ref, number, opening),
    queryFn: async ({ signal }) => {
      const answer = await changeRequestsApi.squashMessage(ref, number, signal);
      if (answer.status !== 'available' || !answer.message || isUsable(answer.message)) {
        return answer;
      }

      signal.throwIfAborted();
      const failure = await renew(signal);

      return failure
        ? { status: 'available', provider: answer.provider, failure }
        : changeRequestsApi.squashMessage(ref, number, signal);
    },
    enabled,
    staleTime: Infinity,
    // The openings are counted anew when the page is.
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** One pull request with its checks. `awaited`: whether a merge of it was asked for and may still come. */
export function useChangeRequestDetails(
  ref: BranchRef,
  number: number | undefined,
  {
    enabled = true,
    awaited,
  }: {
    readonly enabled?: boolean;
    readonly awaited?: (answer: ChangeRequestDetails | undefined, readAt: number) => boolean;
  } = {},
) {
  const { changeRequestsApi } = useAppServices();
  const following = useFollowing<ChangeRequestDetails>(detailsActivity, {
    pushedAt: pushedAtKey(ref),
    ...(awaited === undefined ? {} : { awaited }),
  });

  return useQuery<ChangeRequestDetails, Error, ChangeRequestDetails, QueryKey>({
    queryKey: changeRequestKeys.details(ref, number ?? 0),
    queryFn: ({ signal }) => changeRequestsApi.details(ref, number ?? 0, signal),
    enabled: enabled && number !== undefined,
    staleTime: FOLLOW_MS,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: following,
  });
}
