import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Automation, SetAutomationRequest } from '@nevo/specflow-contracts/automation';
import { useAppServices } from '../../../../app/useAppServices';
import { checkoutGitKey } from '../../../git/read-model';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import { POLL_MS, usePolling } from '../agent/usePolling';
import { workflowRefusalOf } from '../refusal';
import { awaitsLookOf, withoutChosenMissing } from './automationModel';

export const automationKeys = {
  state: (specId: string) => ['specifications', specId, 'automation', 'state'] as const,
  options: (specId: string) => ['specifications', specId, 'automation', 'options'] as const,
};

/** What a change is made of; the revision it is based on is the last one read unless given. */
export type AutomationChange = Omit<SetAutomationRequest, 'expectedRevision'> & {
  readonly basedOn?: number;
};

/** What the pages show of the workflow follows what automation did. */
const digestOf = ({ revision, standing, queued, starts, starting, progress }: Automation): string =>
  JSON.stringify([revision, standing?.number, queued, starts, starting, progress.completed]);

/** How often the state is read until the Runtime looked for the first time after it was switched on. */
const FIRST_LOOK_POLL_MS = 1000;

/**
 * Automation of a Specification. `automation` is absent until it was read and where the Runtime has
 * none (the demo): then nothing about it is shown. While it is on, a start is under way or its file could
 * not be read just now, it is read every few seconds in a visible tab, and a change in it reads the workspace, the Tasks and the checkout again; those are not
 * polled for it.
 * Until the first look after it was switched on it is read every second.
 */
export function useAutomation(specId: string, enabled = true) {
  const { automationApi } = useAppServices();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: automationKeys.state(specId),
    queryFn: ({ signal }) => automationApi.state(specId, signal),
    select: withoutChosenMissing,
    enabled,
    refetchOnWindowFocus: 'always',
  });
  const automation = query.data;
  usePolling(
    // Paused while a start was under way: that start still ends. A file that could not be read now may
    // be readable soon.
    enabled &&
      (automation?.state === 'on' ||
        automation?.starting === true ||
        automation?.unreadable === 'read-failed'),
    () => query.refetch({ cancelRefetch: false }),
    automation && awaitsLookOf(automation) ? FIRST_LOOK_POLL_MS : POLL_MS,
  );

  const digest = automation && digestOf(automation);
  const seen = useRef(digest);
  useEffect(() => {
    const before = seen.current;
    seen.current = digest;
    if (before !== undefined && before !== digest) {
      // The checkout too: the work before the next start is committed.
      void invalidateAfterTaskChange(queryClient, specId);
      void queryClient.invalidateQueries({ queryKey: automationKeys.options(specId) });
    }
  }, [digest, queryClient, specId]);

  const stateKey = automationKeys.state(specId);
  // The state that was read when a conflict was shown: the other change, as the owner sees it.
  const [seenInConflict, setSeenInConflict] = useState<Automation>();
  const change = useMutation({
    mutationFn: ({ basedOn, ...input }: AutomationChange) =>
      automationApi.set(specId, {
        ...input,
        expectedRevision: basedOn ?? automation?.revision ?? 0,
      }),
    // A read that began before the answer is older than it, also one that began while it was awaited.
    onMutate: () => queryClient.cancelQueries({ queryKey: stateKey, exact: true }),
    onSuccess: async (changed) => {
      await queryClient.cancelQueries({ queryKey: stateKey, exact: true });
      // A later change may have been read while this answer was on its way.
      queryClient.setQueryData<Automation>(stateKey, (read) =>
        read && read.revision > changed.revision ? read : changed,
      );
      // What the Runtime found meanwhile has the same revision, and a pause is not read again by itself.
      void queryClient.invalidateQueries({ queryKey: stateKey, exact: true });
    },
    // It may be another one by now; the refusal is shown once that is read.
    onError: async (error) => {
      const refusal = workflowRefusalOf(error);
      const [{ data, isSuccess }] = await Promise.all([
        query.refetch(),
        // A Git operation began after the page was read: the page shows it in place of the action.
        refusal.gitOperation &&
          queryClient.invalidateQueries({ queryKey: checkoutGitKey(specId), exact: true }),
      ]);
      setSeenInConflict(isSuccess && refusal.code === 'WORKFLOW_STATE_CONFLICT' ? data : undefined);
    },
  });

  return {
    automation,
    change,
    seenInConflict: change.isError ? seenInConflict : undefined,
  };
}

/**
 * The Tasks automation could do. `current`: they were read at the state `automation` shows; an older
 * read may still count a Task as open that was completed since.
 */
export function useAutomationOptions(
  specId: string,
  automation: Automation | undefined,
  enabled: boolean,
) {
  const { automationApi } = useAppServices();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: automationKeys.options(specId),
    queryFn: async ({ signal }) => {
      const readAt = queryClient.getQueryData<Automation>(automationKeys.state(specId));
      const { tasks } = await automationApi.options(specId, signal);

      return { tasks, digest: readAt && digestOf(readAt), revision: readAt?.revision ?? 0 };
    },
    enabled,
    staleTime: 0,
  });
  const current =
    automation !== undefined && query.data?.digest === digestOf(automation)
      ? query.data.tasks
      : undefined;

  return { ...query, current };
}
