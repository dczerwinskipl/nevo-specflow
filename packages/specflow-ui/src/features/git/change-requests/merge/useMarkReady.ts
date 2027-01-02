import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  ChangeRequest,
  HostingProvider,
  ReadyChangeRequestResult,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../../../api';
import { useAppServices } from '../../../../app/useAppServices';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { readAfterOperation, readChangeRequestsAgain, type BranchRef } from '../../read-model';
import { isLeftToSpecification, isRefusedByClosing } from '../../remote/outcomes';
import { hostRefusalText } from '../hostFailure';

/** Ends a draft, from the line that says it is one. */
export interface ReadyAction {
  readonly start: () => void;
  readonly pending: boolean;
  /** Why it is still a draft after the last try. */
  readonly failure?: string | undefined;
}

/** Why it is still a draft: nothing after `ready`, as the pull request, read again, says it. */
function failureText(
  answer: ReadyChangeRequestResult | undefined,
  error: unknown,
  provider: HostingProvider,
  now: number,
  locale: string,
): Message | undefined {
  if (isRefusedByClosing(error)) {
    return message('git.page.cause.closing');
  }

  if (isLeftToSpecification(error)) {
    return message('git.branchUpdate.blocker.specification-branch');
  }

  if (error) {
    return !isApiError(error) || error.outcome === 'unknown'
      ? message('git.changeRequests.refusal.silent', { provider: 'SpecFlow' })
      : error.kind === 'forbidden'
        ? message('git.changeRequests.ready.noPermission')
        : message('git.changeRequests.ready.failed');
  }

  switch (answer?.result) {
    case 'unknown':
      return message('git.changeRequests.refusal.silent', { provider: provider.name });
    case 'not-changed':
      return answer.failure
        ? hostRefusalText(answer.failure, provider, now, locale).text
        : message('git.changeRequests.ready.refused', { provider: provider.name });
    default:
      return undefined;
  }
}

/** Ends a draft. Sending it again is safe, so a lost answer needs no more than its reason. */
export function useMarkReady(
  ref: BranchRef,
  provider: HostingProvider,
  { number }: Pick<ChangeRequest, 'number'>,
): ReadyAction {
  const { changeRequestsApi } = useAppServices();
  const queryClient = useQueryClient();
  const { i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { mutate, isPending, data, error } = useMutation({
    mutationFn: () => changeRequestsApi.markReady(ref, number),
    onSettled: () =>
      readAfterOperation(queryClient, ref, () => readChangeRequestsAgain(queryClient, ref)),
  });
  const failure = failureText(data, error, provider, now, i18n.language);

  return {
    start: () => mutate(),
    pending: isPending,
    failure: isPending || !failure ? undefined : say(failure),
  };
}
