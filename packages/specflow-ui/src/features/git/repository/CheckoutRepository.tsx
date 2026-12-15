import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CommitPanel } from '../commit/CommitPanel';
import { RepositoryBlock, type RepositoryPullRequest } from './RepositoryBlock';

/**
 * The Repository block with the Commit panel it opens: what the Overview and the Task page show.
 * `title` names the Specification in the prefilled commit message.
 */
export function CheckoutRepository({
  specId,
  title,
  pullRequest,
  commitEmphasis,
  commitHeld,
}: {
  readonly specId: string;
  readonly title: string;
  readonly pullRequest?: RepositoryPullRequest;
  /** Commit's weight (`RepositoryBlock`): `secondary` while NOW leads with the commit. */
  readonly commitEmphasis?: 'primary' | 'secondary';
  /** Why Commit waits (`RepositoryBlock`): an interrupted attempt's own commit is pending or failed. */
  readonly commitHeld?: string | undefined;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <RepositoryBlock
        specId={specId}
        onCommit={() => setOpen(true)}
        {...(pullRequest ? { pullRequest } : {})}
        {...(commitEmphasis ? { commitEmphasis } : {})}
        {...(commitHeld ? { commitHeld } : {})}
      />
      <CommitPanel
        specId={specId}
        open={open}
        onOpenChange={setOpen}
        defaultMessage={(count) => t('git.commit.defaultMessage', { title, count })}
      />
    </>
  );
}
