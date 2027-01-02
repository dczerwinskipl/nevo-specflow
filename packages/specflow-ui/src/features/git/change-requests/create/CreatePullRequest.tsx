import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAnnouncer } from '../../../../shared/a11y/useAnnouncer';
import { useChangeRequests, type BranchRef } from '../../read-model';
import { useRemoteState } from '../../remote/queries';
import type { OutsideList } from '../LeftOutList';
import { useListFromDialog } from '../useListFromDialog';
import { CreatePullRequestDialog, type UncommittedFiles } from './CreatePullRequestDialog';
import type { CreatePullRequest as Creation } from './useCreatePullRequest';

/**
 * The dialog on the Repository page. It stands apart from the section with its button, which can go
 * while the dialog is open: the host may stop answering, or the branch may need something first.
 */
export function CreatePullRequest({
  of,
  creation,
  uncommitted,
  onOpenList,
  onCloseAutoFocus,
}: {
  /** Whose branch it is of. */
  readonly of: BranchRef;
  readonly creation: Creation;
  readonly uncommitted: UncommittedFiles | undefined;
  /** To the whole list on this page; absent where it cannot be opened. */
  readonly onOpenList: ((list: OutsideList) => void) | undefined;
  /** Without a new pull request to go to. */
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { data: list } = useChangeRequests(of);
  const remote = useRemoteState(of)?.remote.name ?? 'origin';
  const provider = list?.provider;
  const { t } = useTranslation();
  // The dialog announces the rest itself; this one ends it.
  const { announce, region } = useAnnouncer();
  const { isOpen } = creation;
  const leaving = useListFromDialog({ onOpenList, close: creation.close, onCloseAutoFocus });
  useEffect(() => {
    if (isOpen) {
      announce('');
    }
  }, [announce, isOpen]);

  return provider ? (
    <>
      {region}
      <CreatePullRequestDialog
        creation={creation}
        provider={provider}
        open={
          list.status === 'available'
            ? list.changeRequests.find(({ state }) => state === 'open')
            : undefined
        }
        remote={remote}
        uncommitted={uncommitted}
        onOpenList={leaving.openList}
        onCloseAutoFocus={(event) => {
          if (creation.created !== undefined) {
            announce(t(`git.changeRequests.create.created.${provider.term}`));
          }

          const row =
            creation.created === undefined
              ? undefined
              : document.querySelector<HTMLElement>(`[data-pull-request="${creation.created}"]`);
          if (row) {
            event.preventDefault();
            row.focus();
          } else {
            leaving.onCloseAutoFocus(event);
          }
        }}
      />
    </>
  ) : null;
}
