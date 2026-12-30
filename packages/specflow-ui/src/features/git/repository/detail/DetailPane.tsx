import { useQueryClient } from '@tanstack/react-query';
import {
  AppContent,
  AppWorkspaceBody,
  WorkspaceHeader,
  WorkspaceHeaderIdentity,
  useSecondaryNavigation,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { CommitHistoryPanel, useCommitHistoryTitle } from '../../branch-update/CommitHistoryPanel';
import { ChangesViewer } from '../../changes/ChangesViewer';
import { changesStack, type ChangesStackParams } from '../../changes/changesStack';
import { useChangesTitle } from '../../changes/identity/identity';
import { sourceKey } from '../../changes/source';
import { readCheckoutAgain } from '../../read-model';
import { ReviewAfterFile, ReviewInHeader, useFileReviews } from '../merge/FileReview';
import type { Shown } from '../model/selection';
import { NothingYet, NotShown, ShownLoading } from './ShownState';

const ChangesHeading = ({ identity }: Pick<ChangesStackParams, 'identity'>) => (
  <WorkspaceHeader
    title={useChangesTitle(identity)}
    // Its own content: a text among the header's actions is always the filled button.
    identityContent={
      <div className="flex min-w-0 items-center justify-between gap-3">
        <WorkspaceHeaderIdentity headingLevel={2} title={useChangesTitle(identity)} />
        <ReviewInHeader />
      </div>
    }
  />
);

const HistoryHeading = ({ specId }: { readonly specId: string }) => (
  <WorkspaceHeader headingLevel={2} title={useCommitHistoryTitle(specId)} />
);

/** The pane's header: the name of what is open, and nothing the viewer says itself. */
export function DetailHeader({
  specId,
  shown,
}: {
  readonly specId: string;
  readonly shown: Shown;
}) {
  const { t } = useTranslation();
  switch (shown.kind) {
    case 'changes':
      return <ChangesHeading identity={shown.params.identity} />;
    case 'history':
      return <HistoryHeading specId={specId} />;
    default:
      return <WorkspaceHeader headingLevel={2} title={t('git.changes.title')} />;
  }
}

/** Beside the page: the changes of what is chosen, or why there are none. Never nothing. */
export function DetailBody({
  specId,
  shown,
  openKey,
  onMovedBranch,
}: {
  readonly specId: string;
  readonly shown: Shown;
  /** One choice is one object: the viewer goes to its file again only for a new one. */
  readonly openKey: object;
  readonly onMovedBranch: () => void;
}) {
  const stack = useSecondaryNavigation();
  const reviewed = useFileReviews()?.current;
  const client = useQueryClient();
  switch (shown.kind) {
    case 'loading':
      return <ShownLoading />;
    case 'nothing':
      return <NothingYet />;
    case 'history':
      return (
        <AppContent className="w-full">
          <AppWorkspaceBody padding="none" scroll="area">
            {/* Over the history: Back or Close returns to it. */}
            <CommitHistoryPanel
              specId={specId}
              onViewChanges={(target) => void stack.open(changesStack, target)}
            />
          </AppWorkspaceBody>
        </AppContent>
      );
    case 'changes':
      return (
        <ChangesViewer
          key={sourceKey(shown.params.source)}
          {...shown.params}
          openKey={openKey}
          keepsFocus
          namedByHost
          splitByDefault
          onMovedBranch={onMovedBranch}
          afterFiles={reviewed && ((files) => <ReviewAfterFile file={reviewed} files={files} />)}
        />
      );
    default:
      return <NotShown shown={shown} onReadAgain={() => void readCheckoutAgain(client, specId)} />;
  }
}
