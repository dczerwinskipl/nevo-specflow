import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { WorktreeFiles } from '@nevo/specflow-contracts/specs';
import { DisclosureToggle } from '../../../../../shared/actions';
import { Fact } from './Fact';
import { WorktreeFileLists } from './WorktreeFileLists';

const CODE = <span className="font-mono" />;

/** What the Close does with the worktree: removes it, or leaves it on disk and why. */
export function WorktreeFact({
  files,
  keeps,
}: {
  readonly files: WorktreeFiles;
  readonly keeps: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // The choice below names the folder of the copied files; the notes go next to them, which the list
  // says.
  const asks = files.ask.count > 0;
  const listed = !keeps && files.remove.count + files.copy.count > 0;

  return (
    <Fact
      icon="folder"
      title={t('workflowExecution.close.worktree.title')}
      detail={
        files.keepOnly !== undefined ? (
          <>
            {t(`workflowExecution.close.worktree.keepOnly.${files.keepOnly}`)}{' '}
            {t('workflowExecution.close.files.keepConsequence')}
          </>
        ) : keeps ? (
          t('workflowExecution.close.worktree.stays')
        ) : files.copy.count > 0 && !asks ? (
          <Trans
            i18nKey="workflowExecution.close.worktree.removedWithNotes"
            values={{ path: files.copy.destination }}
            components={{ code: CODE }}
          />
        ) : (
          t('workflowExecution.close.worktree.isRemoved')
        )
      }
      action={
        listed ? (
          <DisclosureToggle expanded={open} onClick={() => setOpen(!open)}>
            {t('workflowExecution.close.showFiles')}
          </DisclosureToggle>
        ) : undefined
      }
    >
      {listed && open ? <WorktreeFileLists files={files} namesDestination={asks} /> : null}
    </Fact>
  );
}
