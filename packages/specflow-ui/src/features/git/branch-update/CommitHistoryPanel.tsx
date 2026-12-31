import { createContext, useContext } from 'react';
import {
  AppContent,
  AppWorkspaceBody,
  defineSecondaryStack,
  Typography,
  WorkspaceHeaderIdentity,
  type SecondaryData,
  type SecondaryScreenProps,
  useSecondaryStack,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { translateNow } from '../../../i18n/message';
import { productIcons } from '../../../shared/product-icons';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { changesStack } from '../changes/changesStack';
import {
  useCommitHistorySection,
  type HistoryOfSpecification,
  type OpenBranchCommitChanges,
} from './CommitHistory';
import type { BranchRef } from '../read-model';
import { useBranchCommits } from './queries';

/** What the screen showing the commit history wires in (its routes): where its links lead. */
export interface CommitHistoryLinks {
  readonly onOpenTask: (specId: string, taskId: string) => void;
}

const CommitHistoryLinksContext = createContext<CommitHistoryLinks | null>(null);

/** Gives the commit history, on the Secondary or on its stacked screen, the screen's links. */
export const CommitHistoryLinksProvider = CommitHistoryLinksContext.Provider;

/** What a Specification knows of its commits, with its Tasks and Sessions named from the workspace. */
function useHistoryOfSpecification(specId: string): HistoryOfSpecification {
  const data = useSpecificationWorkspace(specId).data;
  const links = useContext(CommitHistoryLinksContext);

  return {
    specId,
    taskTitle: (taskId) =>
      data?.taskGroups.flatMap((group) => group.tasks).find((task) => task.id === taskId)?.title,
    sessionTitle: (sessionId) => data?.sessions.find((session) => session.id === sessionId)?.title,
    onOpenTask: (taskSpecId, taskId) => links?.onOpenTask(taskSpecId, taskId),
  };
}

/** The panel's title: with the commit count once Git answered. */
export function useCommitHistoryTitle(of: BranchRef): string {
  const { t } = useTranslation();
  const first = useBranchCommits(of).data?.pages[0];

  return first ? t('git.history.heading', { count: first.total }) : t('git.history.title');
}

/**
 * The branch's commit history as the Repository's history panel shows it, the same on the split
 * Secondary and on the stacked screen: what the list is, then the commits. `onViewChanges`: how its
 * host opens a commit's changes, as the Activity history's.
 */
export function CommitHistoryPanel({ of, onViewChanges }: PanelProps) {
  return typeof of === 'string' ? (
    <HistoryOfWork specId={of} onViewChanges={onViewChanges} />
  ) : (
    <History of={of} onViewChanges={onViewChanges} />
  );
}

interface PanelProps {
  readonly of: BranchRef;
  readonly onViewChanges: OpenBranchCommitChanges;
}

const HistoryOfWork = ({
  specId,
  onViewChanges,
}: Pick<PanelProps, 'onViewChanges'> & { readonly specId: string }) => (
  <History
    of={specId}
    specification={useHistoryOfSpecification(specId)}
    onViewChanges={onViewChanges}
  />
);

function History({
  of,
  specification,
  onViewChanges,
}: PanelProps & { readonly specification?: HistoryOfSpecification }) {
  const { t } = useTranslation();
  const history = useCommitHistorySection({ of, specification, onViewChanges });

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

interface HistoryOf {
  readonly of: BranchRef;
}

function useCommitHistoryStackData({ of }: HistoryOf): SecondaryData<HistoryOf> {
  return { status: 'ready', data: { of } };
}

function CommitHistoryHeader({
  data,
}: SecondaryScreenProps<HistoryOf, CommitHistoryPages['history']>) {
  return (
    <WorkspaceHeaderIdentity
      headingLevel={2}
      icon={productIcons.history}
      title={useCommitHistoryTitle(data.of)}
    />
  );
}

function CommitHistoryScreen({
  data,
}: SecondaryScreenProps<HistoryOf, CommitHistoryPages['history']>) {
  const stack = useSecondaryStack<CommitHistoryPages>();

  return (
    <AppContent className="w-content-standard max-w-full">
      <AppWorkspaceBody padding="none" scroll="area">
        {/* A commit's changes are pushed, opened wide: Back returns to the history. */}
        <CommitHistoryPanel
          of={data.of}
          onViewChanges={(target) => void stack.navTo(changesStack, target)}
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** The commit history as a stacked screen (layouts without a split), as the Overview's history. */
export const commitHistoryStack = defineSecondaryStack<HistoryOf, HistoryOf, CommitHistoryPages>({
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
