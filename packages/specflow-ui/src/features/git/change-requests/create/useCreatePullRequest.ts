import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ChangeRequestReference,
  CreateChangeRequestRequest,
  HostingProvider,
  NewChangeRequest,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../../app/useAppServices';
import { message } from '../../../../i18n/message';
import {
  changeRequestKeys,
  endOfReads,
  followCreated,
  readAfterOperation,
  readCheckoutAndHostAgain,
  useNewChangeRequest,
} from '../../read-model';
import { useRemoteState } from '../../remote/queries';
import { outcomeOfAnswer, outcomeOfError, type CreateOutcome } from './createOutcome';

type AvailableForm = Extract<NewChangeRequest, { status: 'available' }>;
export type FormValues = NonNullable<AvailableForm['form']>;

/** What the user changed; the rest follows the form when it is read again. */
export interface Edits {
  readonly title?: string;
  readonly description?: string;
  readonly draft?: boolean;
}

/** The Runtime repeats what the host said for as long: an answer younger than this may be older. */
const REPEATED_MS = 15_000;

const openIn = (answer: SpecChangeRequests | undefined) =>
  answer?.status === 'available'
    ? answer.changeRequests.find(({ state }) => state === 'open')
    : undefined;

/**
 * Creating a pull request of the Specification's branch. What the user typed stays until one is
 * created: after a refusal, an answer that never came, and a closed dialog.
 */
export function useCreatePullRequest(
  specId: string,
  { onOpenPullRequest }: { readonly onOpenPullRequest: (number: number) => void },
) {
  const { changeRequestsApi: api } = useAppServices();
  const queryClient = useQueryClient();
  const { i18n } = useTranslation();
  const remote = useRemoteState(specId);
  // It keeps the time it was opened while it closes, and so what it shows.
  const [opening, setOpening] = useState({ open: false, at: 0 });
  const [edits, setEdits] = useState<Edits>({});
  const [outcome, setOutcome] = useState<CreateOutcome>();
  const [created, setCreated] = useState<number>();
  const isOpen = opening.open;
  const form = useNewChangeRequest(specId, { enabled: isOpen });
  // An answer from before this opening is about another state of the branch.
  const isRead = Math.max(form.dataUpdatedAt, form.errorUpdatedAt) >= opening.at;
  const answer = isRead && !form.isError ? form.data : undefined;

  const readAgain = () =>
    Promise.all([
      form.refetch(),
      // A push moved the branch, also when what came after it failed.
      readCheckoutAndHostAgain(queryClient, specId),
    ]);

  const close = () => setOpening(({ at }) => ({ open: false, at }));

  function finish(
    { number, reference, title, url }: ChangeRequestReference,
    { base, draft }: { readonly base: string; readonly draft: boolean },
  ) {
    followCreated(queryClient, specId, {
      number,
      reference,
      title,
      url,
      state: 'open',
      draft,
      base,
      openedAt: new Date().toISOString(),
    });
    setEdits({});
    setOutcome(undefined);
    setCreated(number);
    close();
  }

  const [working, setWorking] = useState<'creating' | 'checking'>();

  const submit = async (input: CreateChangeRequestRequest, provider: HostingProvider) => {
    setWorking('creating');
    try {
      const result = await api.create(specId, input);
      if (result.result === 'created') {
        finish(result.changeRequest, input);

        return;
      }

      setOutcome(outcomeOfAnswer(result, input, provider, Date.now(), i18n.language));
      readAfterOperation(queryClient, specId, readAgain);
    } catch (error) {
      setOutcome(outcomeOfError(error, provider, remote?.remote.name ?? 'origin', Date.now()));
      readAfterOperation(queryClient, specId, readAgain);
    } finally {
      setWorking(undefined);
    }
  };

  /** After an answer that never came: one that is there now opens, else the form is back. */
  const check = async (since: number, provider: HostingProvider) => {
    setWorking('checking');
    try {
      const wait = since + REPEATED_MS - Date.now();
      if (wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }

      readAfterOperation(queryClient, specId, readAgain);
      // Only what the dialog says next: one that is open, or the form.
      await endOfReads(queryClient, [
        changeRequestKeys.list(specId),
        changeRequestKeys.form(specId),
      ]);
      const list = queryClient.getQueryState<SpecChangeRequests>(changeRequestKeys.list(specId));
      const found = openIn(list?.data);
      if (found) {
        setEdits({});
        setOutcome(undefined);
        close();
        onOpenPullRequest(found.number);

        return;
      }

      const isKnown =
        list?.status === 'success' && list.data?.status === 'available' && !list.data.failure;
      setOutcome((before) =>
        isKnown
          ? {
              kind: 'note',
              retry: true,
              note: {
                title: message(`git.changeRequests.create.notFound.${provider.term}`),
                details: [],
              },
            }
          : before,
      );
    } finally {
      setWorking(undefined);
    }
  };

  return {
    isOpen,
    open: () => {
      setOutcome(undefined);
      setCreated(undefined);
      setOpening({ open: true, at: Date.now() });
      // One can be open by now.
      void queryClient.invalidateQueries({ queryKey: changeRequestKeys.list(specId) });
    },
    close,
    /** Reads the form for the first time. */
    isLoading: !isRead,
    /** The Runtime did not answer for the form. */
    isUnread: isRead && form.isError && outcome === undefined,
    answer,
    reload: () => void form.refetch(),
    isReloading: form.isFetching,
    edits,
    edit: (change: Edits) => setEdits((before) => ({ ...before, ...change })),
    outcome,
    working,
    submit,
    check,
    openPullRequest: (number: number) => {
      close();
      onOpenPullRequest(number);
    },
    /** The number of the one that was just created. */
    created,
    /** The commits a push sends, when they are those the form counts. */
    commitsOf: ({ head }: FormValues) =>
      remote?.branch?.head === head ? (remote.branch.outgoing.commits ?? []) : [],
  };
}

export type CreatePullRequest = ReturnType<typeof useCreatePullRequest>;
