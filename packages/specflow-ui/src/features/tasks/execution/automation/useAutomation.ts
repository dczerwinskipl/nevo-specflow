import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Automation, SetAutomationRequest } from '@nevo/specflow-contracts/automation';
import { useAppServices } from '../../../../app/useAppServices';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import { usePolling } from '../agent/usePolling';
import { workflowRefusalOf } from '../refusal';
import { withoutChosenMissing } from './automationModel';

export const automationKeys = {
  state: (specId: string) => ['specifications', specId, 'automation', 'state'] as const,
  options: (specId: string) => ['specifications', specId, 'automation', 'options'] as const,
};

/** What a change is made of; the revision it is based on is the last one read unless given. */
export type AutomationChange = Omit<SetAutomationRequest, 'expectedRevision'> & {
  readonly basedOn?: number;
};

/** What the pages show of the workflow follows what automation did. */
const digestOf = ({ revision, standing, queued, progress }: Automation): string =>
  JSON.stringify([revision, standing?.number, queued, progress.completed]);

/**
 * When the state is read after automation was switched on: the Runtime answers before it looks. A
 * look can also end as the last one did, so the waiting ends with the last of these reads.
 */
const FIRST_LOOK_READS_MS = [1000, 1000, 2000];

/** What a look changes, as far as it can be recognised. */
const lookOf = ({ state, revision, standing, queued }: Automation): string =>
  JSON.stringify([state, revision, standing?.number, queued]);

/**
 * Automation of a Specification. `automation` is absent until it was read and where the Runtime has
 * none (the demo): then nothing about it is shown. While it is on it is read every few seconds in a
 * visible tab, and a change in it reads the workspace and the Tasks again; those are not polled for it.
 *
 * `awaitsLook`: it was just switched on here and nothing says yet that the Runtime looked. The
 * standing of the last look is then left out.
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
  usePolling(enabled && automation?.state === 'on', () => query.refetch({ cancelRefetch: false }));

  const [answered, setAnswered] = useState<{ readonly look: string; readonly reads: number }>();
  const awaitsLook =
    automation?.state === 'on' &&
    answered !== undefined &&
    answered.reads < FIRST_LOOK_READS_MS.length &&
    answered.look === lookOf(automation);
  const { refetch } = query;
  useEffect(() => {
    if (!awaitsLook) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      void refetch({ cancelRefetch: false }).finally(() =>
        // A change made meanwhile has an answer of its own.
        setAnswered((now) => (now === answered ? { ...answered, reads: answered.reads + 1 } : now)),
      );
    }, FIRST_LOOK_READS_MS[answered.reads]);

    return () => window.clearTimeout(timer);
  }, [answered, awaitsLook, refetch]);

  const digest = automation && digestOf(automation);
  const seen = useRef(digest);
  useEffect(() => {
    const before = seen.current;
    seen.current = digest;
    if (before !== undefined && before !== digest) {
      void invalidateAfterTaskChange(queryClient, specId);
      void queryClient.invalidateQueries({ queryKey: automationKeys.options(specId) });
    }
  }, [digest, queryClient, specId]);

  const stateKey = automationKeys.state(specId);
  // The revision that was read when a conflict was shown: what the owner knows of the other change.
  const [seenInConflict, setSeenInConflict] = useState<number>();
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
      setAnswered(
        changed.state === 'on'
          ? { look: lookOf(withoutChosenMissing(changed)), reads: 0 }
          : undefined,
      );
      queryClient.setQueryData(stateKey, changed);
    },
    // It may be another one by now; the refusal is shown once that is read.
    onError: async (error) => {
      const { data, isSuccess } = await query.refetch();
      setSeenInConflict(
        isSuccess && workflowRefusalOf(error).code === 'WORKFLOW_STATE_CONFLICT'
          ? data.revision
          : undefined,
      );
    },
  });

  return {
    automation: automation && awaitsLook ? { ...automation, standing: undefined } : automation,
    awaitsLook,
    change,
    seenInConflict: change.isError ? seenInConflict : undefined,
  };
}

export function useAutomationOptions(specId: string, enabled: boolean) {
  const { automationApi } = useAppServices();

  return useQuery({
    queryKey: automationKeys.options(specId),
    queryFn: ({ signal }) => automationApi.options(specId, signal),
    enabled,
    staleTime: 0,
  });
}
