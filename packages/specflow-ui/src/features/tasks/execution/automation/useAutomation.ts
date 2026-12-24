import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Automation, SetAutomationRequest } from '@nevo/specflow-contracts/automation';
import { useAppServices } from '../../../../app/useAppServices';
import { invalidateAfterTaskChange } from '../../authoring/queries';
import { usePolling } from '../agent/usePolling';
import { withoutChosenMissing } from './automationModel';

const automationKeys = {
  state: (specId: string) => ['specifications', specId, 'automation', 'state'] as const,
  options: (specId: string) => ['specifications', specId, 'automation', 'options'] as const,
  rights: (specId: string) => ['automation-rights', specId] as const,
};

/** What a change is made of; the revision it is based on is the last one read unless given. */
export type AutomationChange = Omit<SetAutomationRequest, 'expectedRevision'> & {
  readonly basedOn?: number;
};

/** What the pages show of the workflow follows what automation did. */
const digestOf = ({ revision, standing, queued, progress }: Automation): string =>
  JSON.stringify([revision, standing?.number, queued, progress.completed]);

/**
 * Automation of a Specification. `automation` is absent until it was read and where the Runtime has
 * none (the demo): then nothing about it is shown. While it is on it is read every few seconds in a
 * visible tab, and a change in it reads the workspace and the Tasks again; those are not polled for it.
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
  const rights = useQuery({
    queryKey: automationKeys.rights(specId),
    queryFn: ({ signal }) => automationApi.mayChange(specId, signal),
    enabled: enabled && automation !== undefined,
  });
  usePolling(enabled && automation?.state === 'on', () => query.refetch({ cancelRefetch: false }));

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

  const change = useMutation({
    mutationFn: ({ basedOn, ...input }: AutomationChange) =>
      automationApi.set(specId, {
        ...input,
        expectedRevision: basedOn ?? automation?.revision ?? 0,
      }),
    onSuccess: (changed) => queryClient.setQueryData(automationKeys.state(specId), changed),
    // It may be another one by now: the next try is based on what is true then.
    onError: () => query.refetch(),
  });

  return { automation, mayChange: rights.data === true, change };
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
