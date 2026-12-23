import { useTranslation } from 'react-i18next';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { NowRow, nowToneText } from '../now/NowRows';
import { findingGroupsOf } from './findingsModel';

/**
 * Now's one row about the findings of the run, under what was completed last: how many are open, how
 * many of them must be solved, and the way to their list. With none open it counts the closed ones,
 * so what was accepted or rejected stays reachable. A run without a finding has no row.
 */
export function FindingsRow({
  projection,
  onOpen,
}: {
  readonly projection: Pick<WorkflowActionProjection, 'findings' | 'position'>;
  readonly onOpen?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  if (!projection.findings) {
    return null;
  }

  const { closed, ...groups } = findingGroupsOf(projection.findings);
  const blocking = groups.blocking.length;
  const open = blocking + groups.minor.length;
  if (open + closed === 0) {
    return null;
  }

  return (
    <ul className="m-0 grid min-w-0 list-none border-t border-divider p-0 pt-3">
      <NowRow
        data="findings"
        mark={{ icon: productIcons.findings, className: nowToneText.neutral }}
        title={
          open > 0
            ? t('workflowExecution.findings.now.title', { count: open })
            : t('workflowExecution.findings.now.closed', { count: closed })
        }
        facts={
          open === 0 ? undefined : (
            <span className="text-content-secondary">
              {projection.position.kind === 'terminal'
                ? t('workflowExecution.findings.now.ended')
                : blocking > 0
                  ? t('workflowExecution.findings.now.mustSolve', { count: blocking })
                  : t('workflowExecution.findings.now.canStayOpen')}
            </span>
          )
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
