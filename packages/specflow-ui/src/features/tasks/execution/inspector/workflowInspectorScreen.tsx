import {
  AppContent,
  AppWorkspaceBody,
  WorkspaceHeaderIdentity,
  useSecondaryStack,
  type SecondaryScreenProps,
  type SecondaryStackDefinition,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { productIcons } from '../../../../shared/product-icons';
import { feedbackStack } from '../feedback/feedbackStack';
import { WorkflowInspector, type WorkflowInspectorProps } from './WorkflowInspector';

/** Pushes another stack over the inspector: Back returns to the Workflow. */
export type PushSecondaryStack = <
  TRoot extends object,
  TData,
  TPages extends { [K in keyof TPages]: object },
>(
  stack: SecondaryStackDefinition<TRoot, TData, TPages>,
  params: TRoot,
) => void;

/** What a Workflow inspector screen shows: the inspector's reads and how its history opens. */
export type WorkflowInspectorData = Omit<
  WorkflowInspectorProps,
  'onOpenHistory' | 'onOpenFeedback'
> & {
  /** Opens the subject's execution history through `push` (absent: no history entry). */
  readonly openHistory?: (push: PushSecondaryStack) => void;
};

export interface WorkflowInspectorPages {
  inspector: Record<never, never>;
}

/** The Secondary (or stacked) screen's header: the workflow's own name ("Build and review"). */
export function WorkflowInspectorHeader({
  data,
}: SecondaryScreenProps<WorkflowInspectorData, WorkflowInspectorPages['inspector']>) {
  const { t } = useTranslation();

  return (
    <WorkspaceHeaderIdentity
      headingLevel={2}
      icon={productIcons.workflowStep}
      title={data.projection.workflow?.title ?? t('workflowExecution.inspector.title')}
    />
  );
}

/** The inspector in the Secondary column on split layouts, its own screen on Narrow. */
export function WorkflowInspectorScreen({
  data,
}: SecondaryScreenProps<WorkflowInspectorData, WorkflowInspectorPages['inspector']>) {
  const stack = useSecondaryStack<WorkflowInspectorPages>();
  const { openHistory, ...props } = data;
  const push: PushSecondaryStack = (target, params) => void stack.navTo(target, params);

  return (
    <AppContent className="w-full">
      <AppWorkspaceBody scroll="area">
        <WorkflowInspector
          {...props}
          {...(openHistory ? { onOpenHistory: () => openHistory(push) } : {})}
          onOpenFeedback={(ref) =>
            void stack.navTo(feedbackStack, {
              specId: data.subject.specId,
              ...(data.subject.taskId ? { taskId: data.subject.taskId } : {}),
              ref,
            })
          }
        />
      </AppWorkspaceBody>
    </AppContent>
  );
}
