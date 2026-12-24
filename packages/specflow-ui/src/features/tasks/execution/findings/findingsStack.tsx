import { useTranslation } from 'react-i18next';
import {
  AppContent,
  AppWorkspaceBody,
  Button,
  Typography,
  WorkspaceHeaderIdentity,
  defineSecondaryStack,
  type SecondaryData,
  type SecondaryScreenProps,
} from '@nevo/ui';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { LoadingPresentation } from '../../../../app/loading/LoadingPresentation';
import { TextAction } from '../../../../shared/actions';
import { translateNow } from '../../../../i18n/message';
import { useTaskActions } from '../../authoring/useTaskAuthoring';
import { useSpecificationActions } from '../../read-model';
import { needsPolling } from '../agent/agentAttempt';
import { usePolling } from '../agent/usePolling';
import type { WorkflowSubjectRef } from '../api';
import { FindingsView, type ClosedFindings } from './FindingsView';
import {
  findingGroupsOf,
  findingsToConfirmIn,
  findingsUnreadable,
  type NamedFindings,
} from './findingsModel';
import { useFindingsWay } from './useFindingsWay';
import { useFindingsHistory } from './useFindingsHistory';
import { useRunFindings } from './useRunFindings';

/** How often the open screen reads a Task whose agent works: its own page may not be mounted. */
const REFRESH_MS = 10_000;

/** Whose findings: a Task's, or the Specification's own. */
export type FindingsRoot = WorkflowSubjectRef & {
  /** The findings the screen is opened for: shown open, the one the sentence names focused. */
  readonly named?: NamedFindings;
};

/** The reads' own states are the screen's, so it keeps its reading width in every one of them. */
type FindingsState =
  | { readonly kind: 'loading'; readonly fetching: boolean }
  | { readonly kind: 'failed'; readonly retry: () => void }
  | { readonly kind: 'none' }
  /** The run cannot be read now (a changed workflow, a broken Task): nothing is known. */
  | { readonly kind: 'unreadable' }
  | {
      readonly kind: 'ready';
      readonly projection: WorkflowActionProjection;
      readonly history: WorkflowHistory | undefined;
      readonly closed: ClosedFindings;
    };

interface FindingsData {
  readonly subject: WorkflowSubjectRef;
  readonly named: NamedFindings;
  readonly state: FindingsState;
}

interface FindingsPages {
  findings: Record<never, never>;
}

function useFindingsData({
  specId,
  taskId,
  named = [],
}: FindingsRoot): SecondaryData<FindingsData> {
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  const task = useTaskActions(specId, taskId ?? '', taskId !== undefined, 'always');
  const specification = useSpecificationActions(specId, taskId === undefined, 'always');
  const read = taskId === undefined ? specification : task;
  const projection = read.data && findingsToConfirmIn(read.data);
  usePolling(
    taskId !== undefined && projection !== undefined && needsPolling(projection),
    () => task.refetch(),
    REFRESH_MS,
  );
  const history = useFindingsHistory(subject, projection);
  const findings = projection?.findings;
  const closedCount = findings ? findingGroupsOf(findings).closed : 0;
  const list = useRunFindings(subject, closedCount, closedCount > 0);
  const closed: ClosedFindings = list.data
    ? { kind: 'ready', findings: list.data.findings }
    : list.isError
      ? { kind: 'failed', retry: () => void list.refetch() }
      : { kind: 'loading', fetching: list.fetchStatus === 'fetching' };
  const state: FindingsState = projection
    ? findings
      ? { kind: 'ready', projection, history: history.data, closed }
      : { kind: findingsUnreadable(projection) ? 'unreadable' : 'none' }
    : read.isError
      ? { kind: 'failed', retry: () => void read.refetch() }
      : { kind: 'loading', fetching: read.fetchStatus === 'fetching' };

  return { status: 'ready', data: { subject, named, state } };
}

function FindingsHeader() {
  const { t } = useTranslation();

  return <WorkspaceHeaderIdentity headingLevel={2} title={t('workflowExecution.findings.title')} />;
}

function FindingsScreen({ data }: SecondaryScreenProps<FindingsData, Record<never, never>>) {
  const { t } = useTranslation();
  const { state, subject, named } = data;
  const seeWhy = useFindingsWay(subject)({ kind: 'why' });

  return (
    <AppContent className="w-content-standard max-w-full">
      <AppWorkspaceBody padding="none" scroll="area">
        {state.kind === 'ready' ? (
          <FindingsView
            subject={subject}
            projection={state.projection}
            history={state.history}
            closed={state.closed}
            named={named}
          />
        ) : (
          <div className="grid justify-items-start gap-3 p-4" data-findings-state={state.kind}>
            {state.kind === 'loading' ? (
              <LoadingPresentation
                shape="document"
                label={t('workflowExecution.findings.loading')}
                fetching={state.fetching}
              />
            ) : (
              <Typography as="p" variant="body-md" role="status">
                {t(`workflowExecution.findings.${state.kind}`)}
              </Typography>
            )}
            {state.kind === 'unreadable' && seeWhy ? (
              <TextAction chevron="navigate" className="text-body-sm" onClick={seeWhy}>
                {t('workflowExecution.findings.way.why')}
              </TextAction>
            ) : null}
            {state.kind === 'failed' ? (
              <Button variant="secondary" size="sm" onClick={state.retry}>
                {t('common.retry')}
              </Button>
            ) : null}
          </div>
        )}
      </AppWorkspaceBody>
    </AppContent>
  );
}

/**
 * The review findings of one subject's run (workflow-execution.md, "Review findings"), in the
 * Secondary on Wide and stacked on Narrow. Opened from Now's row and from the attention item about
 * findings that repeat.
 */
export const findingsStack = defineSecondaryStack<FindingsRoot, FindingsData, FindingsPages>({
  id: 'review-findings',
  initial: 'findings',
  useData: useFindingsData,
  screens: {
    findings: {
      get title() {
        return translateNow('workflowExecution.findings.title');
      },
      header: FindingsHeader,
      component: FindingsScreen,
    },
  },
});
