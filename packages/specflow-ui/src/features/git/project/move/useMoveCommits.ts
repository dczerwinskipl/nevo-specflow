import { useMutation, useQuery } from '@tanstack/react-query';
import type {
  CommitsMoveObstacle,
  CommitsMovePreview,
  CommitsMoveRequest,
} from '@nevo/specflow-contracts/specs';
import { useState } from 'react';
import { useAppServices } from '../../../../app/useAppServices';
import { isApiError } from '../../../../api';
import { projectRepositoryKeys } from '../../read-model';

/** What is wrong with the name of the new branch; it is said at its field. */
export type NameProblem = Extract<CommitsMoveObstacle, { reason: 'name-refused' | 'name-taken' }>;

const isOfName = (obstacle: CommitsMoveObstacle): obstacle is NameProblem =>
  obstacle.reason === 'name-refused' || obstacle.reason === 'name-taken';

/** Nothing was moved; after any other error nobody knows. */
export const isRefused = (error: unknown): boolean =>
  isApiError(error) && error.outcome === 'not-applied';

export type MoveView =
  | { readonly kind: 'reading' }
  | { readonly kind: 'unread'; readonly error: unknown }
  | {
      readonly kind: 'form' | 'sending';
      readonly preview: CommitsMovePreview;
      readonly problem?: NameProblem | undefined;
    }
  | {
      readonly kind: 'stopped';
      readonly preview: CommitsMovePreview;
      readonly obstacle: CommitsMoveObstacle;
      /** The request was refused, not already the preview. */
      readonly isAnswer: boolean;
    }
  | { readonly kind: 'failed'; readonly preview: CommitsMovePreview; readonly error: unknown }
  | { readonly kind: 'moved'; readonly preview: CommitsMovePreview; readonly name: string };

/**
 * Moves the unpushed commits of the integration branch to a new one. It belongs to the page, not to
 * the section that starts it, which goes once the commits are moved. Closing the dialog stops nothing:
 * what comes of the request then waits for the next opening.
 */
export function useMoveCommits({ onMoved }: { readonly onMoved: () => Promise<void> }) {
  const { projectRepositoryApi } = useAppServices();
  const [isOpen, setOpen] = useState(false);
  const [opening, setOpening] = useState(0);
  const [typed, setTyped] = useState<string>();
  /** Closed before the answer: what came of the request is still to be shown. */
  const [isLeft, setLeft] = useState(false);
  const read = useQuery({
    queryKey: projectRepositoryKeys.commitsMove(opening),
    queryFn: async ({ signal }) => {
      const answer = await projectRepositoryApi.commitsMove(signal);
      if (answer.obstacle?.reason === 'nothing-to-move') {
        // The page still showed some.
        void onMoved();
      }

      return answer;
    },
    enabled: isOpen,
    staleTime: Infinity,
  });
  const move = useMutation({
    mutationFn: ({ request }: { request: CommitsMoveRequest; isRetry: boolean }) =>
      projectRepositoryApi.moveCommits(request),
    // The request before it may have moved some files: what is in the way is read again.
    onSuccess: async ({ moved }, { isRetry }) => {
      if (isRetry && !moved) {
        await read.refetch();
      }
    },
    // Also after an error: the branch may have moved before it.
    onSettled: () => void onMoved(),
  });
  const preview = read.data;
  // The name of a move that was interrupted is settled.
  const name = (preview?.interrupted ? undefined : typed) ?? preview?.name ?? '';

  function viewOf(): MoveView {
    if (preview && move.isPending) {
      return { kind: 'sending', preview };
    }

    if (preview && move.data) {
      if (move.data.moved) {
        return { kind: 'moved', preview, name: move.data.name };
      }

      if (move.variables?.isRetry && read.isError) {
        return { kind: 'unread', error: read.error };
      }

      if (move.variables?.isRetry && preview.obstacle) {
        return { kind: 'stopped', preview, obstacle: preview.obstacle, isAnswer: false };
      }

      const { obstacle } = move.data;
      if (preview.interrupted || !isOfName(obstacle)) {
        return { kind: 'stopped', preview, obstacle, isAnswer: true };
      }

      return {
        kind: 'form',
        preview,
        // Another name is another try.
        ...(name.trim() === move.variables?.request.name ? { problem: obstacle } : {}),
      };
    }

    if (preview && move.error) {
      return { kind: 'failed', preview, error: move.error };
    }

    if (read.isError) {
      return { kind: 'unread', error: read.error };
    }

    if (!preview) {
      return { kind: 'reading' };
    }

    return preview.obstacle
      ? { kind: 'stopped', preview, obstacle: preview.obstacle, isAnswer: false }
      : { kind: 'form', preview };
  }

  return {
    isOpen,
    view: viewOf(),
    name,
    rename: setTyped,
    isReading: read.isFetching,
    /** The request goes on, or did not move them, or may have: nobody has seen its answer. */
    left: isLeft
      ? move.isPending
        ? 'sending'
        : move.data?.moved
          ? undefined
          : move.error && !isRefused(move.error)
            ? 'unknown'
            : 'stopped'
      : undefined,
    open: () => {
      setOpen(true);
      if (!isLeft || move.data?.moved) {
        move.reset();
        setTyped(undefined);
        setOpening((last) => last + 1);
      }

      setLeft(false);
    },
    close: () => {
      setOpen(false);
      setLeft(move.isPending);
    },
    send: () => {
      if (preview?.head && preview.target) {
        const { branch, head, target } = preview;
        move.mutate({
          request: { branch, head, target: target.head, name: name.trim() },
          isRetry: false,
        });
      }
    },
    /** The same request. */
    retry: () => move.variables && move.mutate({ ...move.variables, isRetry: true }),
    checkAgain: () => void read.refetch().then(() => move.reset()),
  };
}

export type MoveCommits = ReturnType<typeof useMoveCommits>;
