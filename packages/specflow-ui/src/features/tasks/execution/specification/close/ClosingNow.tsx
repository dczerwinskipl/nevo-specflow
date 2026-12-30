import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { AccentBlock, Typography } from '@nevo/ui';
import { productIcons } from '../../../../../shared/product-icons';
import { WorkspaceSection } from '../../../../../shared/workspace-section';
import { ClosingProgress } from '../../../../git';
import { useSpecificationWorkspace } from '../../../../specs/read-model';
import { WorkflowEntryButton } from '../../now/WorkflowEntryButton';
import { ClosingAction, ClosingRefusal } from './ClosingAction';
import type { ClosingControls } from './useClosingCommands';

/**
 * Now while the Specification is being closed: only that, wherever its workflow stands, because
 * nothing of the workflow can be done. The workflow itself can still be read.
 */
export function ClosingNow({
  specId,
  closing,
  commands,
  headingId,
  onOpenWorkflow,
}: {
  readonly specId: string;
  readonly closing: SpecificationClosing;
  readonly commands: ClosingControls;
  readonly headingId: string;
  readonly onOpenWorkflow?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const title = useSpecificationWorkspace(specId).data?.title ?? specId;

  return (
    <AccentBlock aria-labelledby={headingId} role="region" bleed="narrow" data-workflow-now="">
      <div className="grid gap-2" data-now-closing="">
        <WorkspaceSection.Header
          id={headingId}
          title={t('workflowExecution.now.heading')}
          icon={productIcons.now}
          headingTag="h2"
          actions={onOpenWorkflow ? <WorkflowEntryButton onOpen={onOpenWorkflow} /> : undefined}
        />
        <div className="grid gap-2" aria-live="polite">
          <Typography as="p" variant="title-sm">
            {t('git.next.closing.title')}
          </Typography>
          <ClosingProgress specId={specId} closing={closing} />
          <ClosingRefusal refusal={commands.refusal} />
        </div>
        {/* 24 px from the facts; while it goes on by itself there is nothing to do. */}
        <div className="mt-4 flex flex-wrap gap-2 empty:hidden" data-slot="workflow-actions">
          <ClosingAction specId={specId} title={title} closing={closing} commands={commands} />
        </div>
      </div>
    </AccentBlock>
  );
}
