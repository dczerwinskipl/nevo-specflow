import { useQueryClient } from '@tanstack/react-query';
import { AppContent, AppWorkspaceBody, WorkspaceHeader, useSecondaryNavigation } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { CommitHistoryPanel, useCommitHistoryTitle } from '../../branch-update/CommitHistoryPanel';
import { ChangesViewer } from '../../changes/ChangesViewer';
import { changesStack, type ChangesStackParams } from '../../changes/changesStack';
import { useChangesTitle } from '../../changes/identity/identity';
import { sourceKey } from '../../changes/source';
import { readCheckoutAgain, type BranchRef } from '../../read-model';
import { mergePartsOf } from '../merge/MergeFileParts';
import type { Shown } from '../model/selection';
import { NoChanges, NotShown, ShownLoading } from './ShownState';

const ChangesHeading = ({ identity }: Pick<ChangesStackParams, 'identity'>) => (
  <WorkspaceHeader headingLevel={2} title={useChangesTitle(identity)} />
);

const HistoryHeading = ({ of }: { readonly of: BranchRef }) => (
  <WorkspaceHeader headingLevel={2} title={useCommitHistoryTitle(of)} />
);

/** The pane's header: the name of what is open, and nothing the viewer says itself. */
export function DetailHeader({
  of,
  shown,
}: {
  /** Whose branch it is. */
  readonly of: BranchRef;
  readonly shown: Shown;
}) {
  const { t } = useTranslation();
  switch (shown.kind) {
    case 'changes':
      return <ChangesHeading identity={shown.params.identity} />;
    case 'history':
      return <HistoryHeading of={of} />;
    default:
      return <WorkspaceHeader headingLevel={2} title={t('git.changes.title')} />;
  }
}

/** Beside the page: the changes of what is chosen, or why there are none. Never nothing. */
export function DetailBody({
  of,
  shown,
  openKey,
  onMovedBranch,
}: {
  /** Whose branch it is. */
  readonly of: BranchRef;
  readonly shown: Shown;
  /** One choice is one object: the viewer goes to its file again only for a new one. */
  readonly openKey: object;
  readonly onMovedBranch: () => void;
}) {
  const stack = useSecondaryNavigation();
  const client = useQueryClient();
  switch (shown.kind) {
    case 'loading':
      return <ShownLoading />;
    case 'nothing':
      return <NoChanges of={of} shown={shown} />;
    case 'history':
      return (
        <AppContent className="w-full">
          <AppWorkspaceBody padding="none" scroll="area">
            {/* Over the history: Back or Close returns to it. */}
            <CommitHistoryPanel
              of={of}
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
          onMovedBranch={onMovedBranch}
          hostParts={mergePartsOf(shown.params.source)}
        />
      );
    default:
      return (
        <NotShown of={of} shown={shown} onReadAgain={() => void readCheckoutAgain(client, of)} />
      );
  }
}
