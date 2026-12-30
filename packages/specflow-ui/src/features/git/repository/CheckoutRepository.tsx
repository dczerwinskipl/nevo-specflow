import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CommitPanel } from '../commit/CommitPanel';
import { RepositoryBlock } from './RepositoryBlock';

/**
 * The Repository block with the Commit panel it opens: what the Overview and the Task page show.
 * `title` names the Specification in the prefilled commit message.
 */
export function CheckoutRepository({
  specId,
  title,
  pullRequest,
  unpushed,
  commitEmphasis,
  onOpenRepository,
}: {
  readonly specId: string;
  readonly title: string;
  /** The pull request among the facts (`RepositoryBlock`). */
  readonly pullRequest?: ReactNode;
  /** Commits that wait for a push (`RepositoryBlock`). */
  readonly unpushed?: number;
  /** Commit's weight (`RepositoryBlock`): `secondary` while NOW leads with the commit. */
  readonly commitEmphasis?: 'primary' | 'secondary';
  /** The link to the Repository screen (`RepositoryBlock`). */
  readonly onOpenRepository?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <RepositoryBlock
        specId={specId}
        onCommit={() => setOpen(true)}
        pullRequest={pullRequest}
        {...(unpushed ? { unpushed } : {})}
        {...(commitEmphasis ? { commitEmphasis } : {})}
        {...(onOpenRepository ? { onOpenRepository } : {})}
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
