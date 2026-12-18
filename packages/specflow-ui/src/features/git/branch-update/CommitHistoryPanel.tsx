import { createContext, useContext, type ReactNode } from 'react';
import {
  AppContent,
  AppWorkspace,
  AppWorkspaceBody,
  defineSecondaryStack,
  Typography,
  WorkspaceHeader,
  WorkspaceHeaderIdentity,
  type SecondaryData,
  type SecondaryScreenProps,
  useSecondaryNavigation,
  useSecondaryStack,
  useWorkspaceCapabilities,
  type WorkspaceHeaderAction,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { translateNow } from '../../../i18n/message';
import { productIcons } from '../../../shared/product-icons';
import { useHistoryPanel } from '../../../shared/history-panel/useHistoryPanel';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { changesStack } from '../changes/changesStack';
import { useCommitHistorySection, type OpenBranchCommitChanges } from './CommitHistory';
import { useBranchCommits } from './queries';

/**
 * What the screen showing the commit history wires in (its routes): where its links lead, and the
 * visit's remembered show/hide choice of the panel.
 */
export interface CommitHistoryLinks {
  readonly onOpenTask: (specId: string, taskId: string) => void;
  readonly panelChoice: readonly [boolean | undefined, (open: boolean) => void];
}

const CommitHistoryLinksContext = createContext<CommitHistoryLinks | null>(null);

/** Gives the commit history, on the Secondary or on its stacked screen, the screen's links. */
export const CommitHistoryLinksProvider = CommitHistoryLinksContext.Provider;

const NO_CHOICE: CommitHistoryLinks['panelChoice'] = [undefined, () => undefined];

/** The remembered panel choice the screen wires in (none outside a wired screen). */
function useCommitHistoryPanelChoiceOf(): CommitHistoryLinks['panelChoice'] {
  return useContext(CommitHistoryLinksContext)?.panelChoice ?? NO_CHOICE;
}

/** The history read for a Specification, with its Tasks and Sessions named from the workspace. */
function useCommitHistory(specId: string, onViewChanges: OpenBranchCommitChanges) {
  const data = useSpecificationWorkspace(specId).data;
  const links = useContext(CommitHistoryLinksContext);

  return useCommitHistorySection({
    specId,
    taskTitle: (taskId) =>
      data?.taskGroups.flatMap((group) => group.tasks).find((task) => task.id === taskId)?.title,
    sessionTitle: (sessionId) => data?.sessions.find((session) => session.id === sessionId)?.title,
    onOpenTask: (taskSpecId, taskId) => links?.onOpenTask(taskSpecId, taskId),
    onViewChanges,
  });
}

/** The panel's title: with the commit count once Git answered. */
function useCommitHistoryTitle(specId: string): string {
  const { t } = useTranslation();
  const first = useBranchCommits(specId).data?.pages[0];

  return first ? t('git.history.heading', { count: first.total }) : t('git.history.title');
}

/**
 * The branch's commit history as the Repository's history panel shows it, the same on the split
 * Secondary and on the stacked screen: what the list is, then the commits. `onViewChanges`: how its
 * host opens a commit's changes, as the Activity history's.
 */
export function CommitHistoryPanel({
  specId,
  onViewChanges,
}: {
  readonly specId: string;
  readonly onViewChanges: OpenBranchCommitChanges;
}) {
  const { t } = useTranslation();
  const history = useCommitHistory(specId, onViewChanges);

  return (
    <aside
      className="grid min-w-0 gap-3 p-4"
      aria-label={t('git.history.title')}
      data-repository-history=""
    >
      {history?.description ? (
        <Typography variant="body-sm" className="text-content-muted">
          {history.description}
        </Typography>
      ) : null}
      {history?.content}
    </aside>
  );
}

interface CommitHistoryPages {
  history: Record<never, never>;
}

function useCommitHistoryStackData({
  specId,
}: {
  specId: string;
}): SecondaryData<{ readonly specId: string }> {
  return { status: 'ready', data: { specId } };
}

function CommitHistoryHeader({
  data,
}: SecondaryScreenProps<{ readonly specId: string }, CommitHistoryPages['history']>) {
  return (
    <WorkspaceHeaderIdentity
      headingLevel={2}
      icon={productIcons.history}
      title={useCommitHistoryTitle(data.specId)}
    />
  );
}

function CommitHistoryScreen({
  data,
}: SecondaryScreenProps<{ readonly specId: string }, CommitHistoryPages['history']>) {
  const stack = useSecondaryStack<CommitHistoryPages>();

  return (
    <AppContent className="w-content-standard max-w-full">
      <AppWorkspaceBody padding="none" scroll="area">
        {/* A commit's changes are pushed, opened wide: Back returns to the history. */}
        <CommitHistoryPanel
          specId={data.specId}
          onViewChanges={(target) => void stack.navTo(changesStack, target)}
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** The commit history as a stacked screen (layouts without a split), as the Overview's history. */
export const commitHistoryStack = defineSecondaryStack<
  { specId: string },
  { readonly specId: string },
  CommitHistoryPages
>({
  id: 'specification-commit-history',
  initial: 'history',
  useData: useCommitHistoryStackData,
  screens: {
    history: {
      get title() {
        return translateNow('git.history.title');
      },
      header: CommitHistoryHeader,
      component: CommitHistoryScreen,
    },
  },
});

/**
 * The Repository's commit history behind a Primary header control, as the Overview's Activity
 * history: on split layouts a declarative Secondary the control shows or hides (open by default
 * when the branch has commits, the user's choice kept for the visit); on stacked layouts the
 * control opens it as a stacked screen. Call it inside the screen's `AppWorkspaceProvider`.
 */
export function useCommitHistoryPanel(specId: string): {
  readonly action: WorkspaceHeaderAction;
  readonly secondary: ReactNode;
} {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const secondaryNavigation = useSecondaryNavigation();
  const commits = useBranchCommits(specId);
  const first = commits.data?.pages[0];
  // Known once Git answered (a failed read shows the panel's error only when opened).
  const hasEntries = first !== undefined ? first.total > 0 : commits.isError ? false : undefined;
  const panel = useHistoryPanel(useCommitHistoryPanelChoiceOf(), hasEntries);
  const title = useCommitHistoryTitle(specId);
  const label = t('git.history.title');

  return {
    action: supportsSplit
      ? {
          id: 'history',
          icon: productIcons.history,
          presentation: 'icon',
          label,
          pressed: panel.visible,
          direct: 'always',
          onPress: () => void panel.toggle(),
        }
      : {
          id: 'history',
          icon: productIcons.history,
          label,
          onPress: () => void secondaryNavigation.open(commitHistoryStack, { specId }),
        },
    secondary: (
      <AppWorkspace.Secondary
        open={panel.open}
        onOpenChange={panel.setOpen}
        header={<WorkspaceHeader as="h2" title={title} />}
      >
        <AppContent>
          <AppWorkspaceBody padding="none" scroll="area">
            {/* Over the history, as the Activity history's: Back or Close returns to it. */}
            <CommitHistoryPanel
              specId={specId}
              onViewChanges={(target) => void secondaryNavigation.open(changesStack, target)}
            />
          </AppWorkspaceBody>
        </AppContent>
      </AppWorkspace.Secondary>
    ),
  };
}
