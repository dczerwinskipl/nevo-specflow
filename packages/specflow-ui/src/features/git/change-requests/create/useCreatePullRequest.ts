import { useEffect, useRef, useState } from 'react';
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
import { newId } from '../../../../shared/ids/newId';
import {
  changeRequestKeys,
  creationStageRead,
  endOfReads,
  followCreated,
  readAfterOperation,
  readCheckoutAndHostAgain,
  useCreationStage,
  useNewChangeRequest,
} from '../../read-model';
import { branchRemoteRefusal } from '../../remote/outcomes';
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

/** The request that was sent last in this opening, with the form it was sent from. */
export interface Attempt {
  readonly operationId: string;
  readonly form: FormValues;
  readonly draft: boolean;
}

/** The Runtime repeats what the host said for as long: an answer younger than this may be older. */
const REPEATED_MS = 15_000;

/** One into another base is not what was asked for. */
const openInto = (base: string | undefined, answer: SpecChangeRequests | undefined) =>
  answer?.status === 'available'
    ? answer.changeRequests.find((one) => one.state === 'open' && one.base === base)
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
  const [attempt, setAttempt] = useState<Attempt>();
  const [working, setWorking] = useState<'creating' | 'checking'>();
  // Before the state has reached the screen: a second submit of the same moment.
  const inFlight = useRef(false);
  // Says of an answer whether the dialog that asked for it is still the one that is open.
  const openings = useRef(0);
  useEffect(
    () => () => {
      openings.current += 1;
    },
    [],
  );
  // The host has none: known until the dialog is opened again.
  const [hasNoDrafts, setHasNoDrafts] = useState(false);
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

  const close = () => {
    openings.current += 1;
    // The next opening reads its own; it would join the one that still runs.
    void queryClient.cancelQueries({ queryKey: changeRequestKeys.form(specId), exact: true });
    setOpening(({ at }) => ({ open: false, at }));
  };

  function follow(
    { number, reference, title, url }: ChangeRequestReference,
    { base, draft }: { readonly base: string; readonly draft: boolean },
    isPushed: boolean,
  ) {
    followCreated(
      queryClient,
      specId,
      {
        number,
        reference,
        title,
        url,
        state: 'open',
        draft,
        base,
        openedAt: new Date().toISOString(),
      },
      isPushed,
    );
  }

  // Without a push it has one step: nothing to follow.
  const stage = useCreationStage(
    specId,
    attempt?.operationId,
    working === 'creating' && attempt?.form.push !== undefined,
  );

  const submit = async (
    sent: FormValues,
    texts: Pick<CreateChangeRequestRequest, 'title' | 'description' | 'draft'>,
    provider: HostingProvider,
  ) => {
    if (inFlight.current) {
      return;
    }

    inFlight.current = true;
    const asked = openings.current;
    const { branch, head, base, push } = sent;
    // A new one for each attempt: the stage of the last one is not the stage of this one.
    const operationId = newId();
    const input = {
      operationId,
      branch,
      head,
      base,
      ...(push ? { push: push.kind } : {}),
      ...texts,
    };
    const stageRead = () => creationStageRead(queryClient, specId, operationId);
    setAttempt({ operationId, form: sent, draft: texts.draft });
    setWorking('creating');
    try {
      const result = await api.create(specId, input);
      if (result.result === 'created') {
        follow(result.changeRequest, input, result.pushed);
        // The page can have been left: the form is then read by the dialog of the one that came back.
        if (openings.current === asked) {
          setOutcome(undefined);
          setCreated(result.changeRequest.number);
          close();
        }

        return;
      }

      if (result.result === 'not-created' && result.reason === 'drafts-not-supported') {
        setHasNoDrafts(true);
      }

      setOutcome(
        outcomeOfAnswer(
          result,
          { ...input, stage: stageRead() },
          provider,
          Date.now(),
          i18n.language,
        ),
      );
      readAfterOperation(queryClient, specId, readAgain, result.pushed ? 'push' : undefined);
    } catch (error) {
      setOutcome(
        outcomeOfError(
          error,
          provider,
          remote?.remote.name ?? 'origin',
          Date.now(),
          push === undefined ? undefined : { stage: stageRead() },
        ),
      );
      const isPushed = branchRemoteRefusal(error)?.pushed === true;
      readAfterOperation(queryClient, specId, readAgain, isPushed ? 'push' : undefined);
    } finally {
      inFlight.current = false;
      setWorking(undefined);
      void queryClient.cancelQueries({ queryKey: changeRequestKeys.creation(specId, operationId) });
    }
  };

  /**
   * After an answer that never came: one that is there now opens, else the form is back. It can take
   * longer than the dialog is open: then what it finds is for nobody, also not for the next opening.
   */
  const check = async (since: number, provider: HostingProvider) => {
    const asked = openings.current;
    const isLeft = () => openings.current !== asked;
    setWorking('checking');
    try {
      const wait = since + REPEATED_MS - Date.now();
      if (wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (isLeft()) {
          return;
        }
      }

      readAfterOperation(queryClient, specId, readAgain);
      // Only what the dialog says next: one that is open, or the form.
      await endOfReads(queryClient, [
        changeRequestKeys.list(specId),
        changeRequestKeys.form(specId),
      ]);
      if (isLeft()) {
        return;
      }

      const list = queryClient.getQueryState<SpecChangeRequests>(changeRequestKeys.list(specId));
      const found = openInto(attempt?.form.base, list?.data);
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
              note: {
                title: message(`git.changeRequests.create.notFound.${provider.term}`),
                details: [],
              },
            }
          : before,
      );
    } finally {
      if (!isLeft()) {
        setWorking(undefined);
      }
    }
  };

  return {
    isOpen,
    open: () => {
      // The dialog is there, with its request.
      if (inFlight.current) {
        return;
      }

      // The dialog shows what was sent while it closes on the new one.
      if (created !== undefined) {
        setEdits({});
      }

      setOutcome(undefined);
      setAttempt(undefined);
      setCreated(undefined);
      setWorking(undefined);
      setHasNoDrafts(false);
      openings.current += 1;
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
    /** The host refused a draft in this opening. */
    hasNoDrafts,
    attempt,
    /** What the request in flight does, for a form with a push. */
    stage,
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
