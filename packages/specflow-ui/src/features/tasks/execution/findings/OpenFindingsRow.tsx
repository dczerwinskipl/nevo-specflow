import { useTranslation } from 'react-i18next';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { NowRow, nowToneText } from '../now/NowRows';

/**
 * Now's one row about the open findings of the run, under what was completed last: how many, how
 * many of them must be solved, and the way to their list. Without an open finding there is no row.
 */
export function OpenFindingsRow({
  projection,
  onOpen,
}: {
  readonly projection: Pick<WorkflowActionProjection, 'findings' | 'position'>;
  readonly onOpen?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const open = projection.findings?.open ?? [];
  if (open.length === 0) {
    return null;
  }

  const blocking = open.filter((finding) => finding.severity === 'blocking').length;

  return (
    <ul className="m-0 grid min-w-0 list-none border-t border-divider p-0 pt-3">
      <NowRow
        data="open-findings"
        mark={{ icon: productIcons.findings, className: nowToneText.neutral }}
        title={t('workflowExecution.findings.now.title', { count: open.length })}
        facts={
          <span className="text-content-secondary">
            {projection.position.kind === 'terminal'
              ? t('workflowExecution.findings.now.ended')
              : blocking > 0
                ? t('workflowExecution.findings.now.mustSolve', { count: blocking })
                : t('workflowExecution.findings.now.canStayOpen')}
          </span>
        }
        commands={
          onOpen ? (
            <span className="text-body-sm">
              <TextAction chevron="navigate" onClick={onOpen}>
                {t('workflowExecution.findings.view')}
              </TextAction>
            </span>
          ) : undefined
        }
      />
    </ul>
  );
}
