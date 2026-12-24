import { useTranslation } from 'react-i18next';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { NowFacts, NowRow, nowToneText } from '../now/NowRows';
import { findingGroupsOf, findingsToConfirmIn } from './findingsModel';

/**
 * Now's one row about the findings of the run, under what was completed last: how many are open, how
 * many of them are blocking, and the way to their list. New ones in a result or a held suspension that
 * waits for the owner's confirmation are named before they confirm it. With neither it counts the closed ones, so
 * what was accepted or rejected stays reachable. A run without a finding has no row.
 */
export function FindingsRow({
  projection,
  onOpen,
}: {
  readonly projection: Pick<WorkflowActionProjection, 'findings' | 'position' | 'heldSuspension'>;
  readonly onOpen?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const { findings } = findingsToConfirmIn(projection);
  if (!findings) {
    return null;
  }

  const { closed, ...groups } = findingGroupsOf(findings);
  const blocking = groups.blocking.length;
  const open = blocking + groups.minor.length;
  const pending = groups.pending.length;
  if (open + pending + closed === 0) {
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
            : pending > 0
              ? t('workflowExecution.findings.now.pending', { count: pending })
              : t('workflowExecution.findings.now.closed', { count: closed })
        }
        facts={
          open === 0 ? undefined : (
            <NowFacts
              parts={[
                projection.position.kind === 'terminal'
                  ? t('workflowExecution.findings.now.ended', { count: open })
                  : blocking > 0
                    ? t('workflowExecution.findings.now.blocking', { count: blocking })
                    : t('workflowExecution.findings.now.minor', { count: open }),
                pending > 0 && t('workflowExecution.findings.now.pendingToo', { count: pending }),
              ]}
            />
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
