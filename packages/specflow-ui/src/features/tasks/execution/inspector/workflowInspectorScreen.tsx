import {
  AppContent,
  AppWorkspaceBody,
  WorkspaceHeaderIdentity,
  type SecondaryScreenProps,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { productIcons } from '../../../../shared/product-icons';
import { WorkflowInspector, type WorkflowInspectorProps } from './WorkflowInspector';

/** What a Workflow inspector screen shows: the inspector's own props. */
export type WorkflowInspectorData = WorkflowInspectorProps;

export interface WorkflowInspectorPages {
  inspector: Record<never, never>;
}

/** The Secondary (or stacked) screen's header: "Workflow", as NOW's entry names it. */
export function WorkflowInspectorHeader() {
  const { t } = useTranslation();

  return (
    <WorkspaceHeaderIdentity
      headingLevel={2}
      icon={productIcons.workflowStep}
      title={t('workflowExecution.inspector.title')}
    />
  );
}

/** The inspector in the Secondary column on split layouts, its own screen on Narrow. */
export function WorkflowInspectorScreen({
  data,
}: SecondaryScreenProps<WorkflowInspectorData, WorkflowInspectorPages['inspector']>) {
  return (
    <AppContent className="w-full">
      <AppWorkspaceBody scroll="area">
        <WorkflowInspector {...data} />
      </AppWorkspaceBody>
    </AppContent>
  );
}
