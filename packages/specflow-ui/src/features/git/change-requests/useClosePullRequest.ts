import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ChangeRequest, HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import {
  changeRequestKeys,
  readAfterOperation,
  readChangeRequestsAgain,
  useAwaitedRead,
  useLastAnswer,
  type NamedBranch,
} from '../read-model';
import type { RemoteNotice } from '../remote/outcomes';
import { closeErrorNotice, closeNotice } from './closeNotice';

export interface ClosePullRequest {
  /** What the open dialog asks about. */
  readonly asked:
    | {
        readonly pull: ChangeRequest;
        readonly provider: HostingProvider;
        /** Commits that are only on this computer, and so not in it. */
        readonly localCommits: number;
      }
    | undefined;
  readonly isPending: boolean;
  /** Why the open one was not closed, while the list says the same of it. */
  readonly notice: RemoteNotice | undefined;
  readonly open: () => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** What the list says of the open one that decides whether it can be closed. */
const factsOf = ({ number, headCommit, base, integrated }: ChangeRequest): string =>
  JSON.stringify([number, headCommit, base, integrated !== undefined]);

/** Closes the open pull request of a branch by its name, whose work the integration branch has. */
export function useClosePullRequest(
  ref: NamedBranch,
  {
    pull,
    provider,
    target,
  }: {
    /** The open one, as the list has it. */
    readonly pull: ChangeRequest | undefined;
    readonly provider: HostingProvider | undefined;
    readonly target: string;
  },
): ClosePullRequest {
  const { changeRequestsApi } = useAppServices();
  const client = useQueryClient();
  const { i18n } = useTranslation();
  const now = useNow();
  // Of one number: another one that is opened is not what was asked about.
  const [asked, setAsked] = useState<number | undefined>(undefined);
  const close = useMutation({
    mutationFn: ({ number, headCommit }: { number: number; headCommit: string }) =>
      changeRequestsApi.close(ref, number, { headCommit }),
    onSettled: () => {
      setAsked(undefined);
      readAfterOperation(client, ref, () => readChangeRequestsAgain(client, ref));
    },
  });
  // The answer is about the pull request as the list has it right after. It holds while a later list says
  // the same, such as one that is read on the return to the window, and until the user's own fetch: that
  // can bring to the integration branch what was missing.
  const isListAwaited = useAwaitedRead(ref, changeRequestKeys.list(ref)) !== undefined;
  const fetchedAt = useLastAnswer(ref, 'fetch');
  const about = JSON.stringify([pull && factsOf(pull), fetchedAt]);
  const [answered, setAnswered] = useState<{ readonly about: string; readonly isOver?: true }>();
  if ((close.isSuccess || close.isError) && !isListAwaited) {
    if (!answered) {
      setAnswered({ about });
    } else if (!answered.isOver && answered.about !== about) {
      setAnswered({ about, isOver: true });
    }
  }

  const integrated = pull?.integrated;
  // It ended, or got new commits: there is nothing left to ask.
  if (asked !== undefined && !close.isPending && (asked !== pull?.number || !integrated)) {
    setAsked(undefined);
  }

  const isAnswered =
    pull !== undefined && close.variables?.number === pull.number && answered?.about === about;
  const said = provider && pull && { pull, provider, target, now, locale: i18n.language };

  return {
    asked:
      pull && provider && integrated && asked === pull.number
        ? { pull, provider, localCommits: integrated.localCommits ?? 0 }
        : undefined,
    isPending: close.isPending,
    notice:
      !isAnswered || answered.isOver || !said
        ? undefined
        : close.isError
          ? closeErrorNotice(close.error, said)
          : close.data && closeNotice(close.data, said),
    open: () => {
      close.reset();
      setAnswered(undefined);
      setAsked(pull?.number);
    },
    onCancel: () => setAsked(undefined),
    onConfirm: () => {
      if (pull && integrated && !close.isPending) {
        close.mutate({ number: pull.number, headCommit: integrated.headCommit });
      }
    },
  };
}
