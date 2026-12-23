import { useTranslation } from 'react-i18next';
import { MarkdownDocument, cn } from '@nevo/ui';
import type { Finding, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import { personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { attemptIn, findingStandingOf } from './findingsModel';

/** The problem itself, as its author wrote it: the first paragraph leads, the rest is its detail. */
export function FindingText({
  source,
  size = 'md',
}: {
  readonly source: string;
  /** `sm` in a dialog, where the title and the fields lead. */
  readonly size?: 'md' | 'sm';
}) {
  const labels = useMarkdownLabels();

  return (
    <MarkdownDocument
      source={source}
      labels={labels}
      headingOffset={3}
      relativeHeadings
      textSize="compact"
      headingSize="compact"
      className={cn(
        '[&>p:first-child]:text-content-primary',
        size === 'md' && '[&>p:first-child]:text-body-md [&>p:first-child]:font-medium',
      )}
    />
  );
}

/** "Not fixed yet: The first request keeps it." The text follows its lead on the same line. */
export function FindingLine({
  lead,
  leadClassName,
  source,
}: {
  readonly lead: string;
  readonly leadClassName?: string;
  readonly source?: string | undefined;
}) {
  const labels = useMarkdownLabels();

  return (
    <div className="min-w-0 text-body-sm text-content-secondary [overflow-wrap:anywhere]">
      <span className={cn(leadClassName)}>{source ? `${lead}: ` : lead}</span>
      {source ? (
        <MarkdownDocument
          source={source}
          labels={labels}
          headingOffset={3}
          relativeHeadings
          textSize="compact"
          headingSize="compact"
          className="contents [&>p:first-child]:inline"
        />
      ) : null}
    </div>
  );
}

/**
 * Where an open finding stands: who said what last. Once the workflow ended nobody answers any more:
 * it was left open, and what was said last follows.
 */
export function FindingStanding({
  finding,
  ended = false,
  history,
}: {
  readonly finding: Finding;
  readonly ended?: boolean;
  /** Says who answered; until it is read, a dispute names nobody. */
  readonly history: WorkflowHistory | undefined;
}) {
  const { t } = useTranslation();
  if (!ended) {
    return <LastWord finding={finding} history={history} />;
  }

  return (
    <>
      <FindingLine lead={t('workflowExecution.findings.state.ended')} />
      {findingStandingOf(finding).kind === 'waiting' ? null : (
        <LastWord finding={finding} history={history} />
      )}
    </>
  );
}

function LastWord({
  finding,
  history,
}: {
  readonly finding: Finding;
  readonly history: WorkflowHistory | undefined;
}) {
  const { t } = useTranslation();
  const viewer = useViewer();
  const standing = findingStandingOf(finding);
  switch (standing.kind) {
    case 'waiting':
      return <FindingLine lead={t('workflowExecution.findings.state.waiting')} />;
    case 'reported-fixed':
      return (
        <FindingLine
          lead={t('workflowExecution.findings.state.reportedFixed')}
          source={standing.text}
        />
      );
    case 'not-fixed':
      return (
        <FindingLine
          lead={t('workflowExecution.findings.state.notFixed')}
          leadClassName="text-status-attention"
          source={standing.text}
        />
      );
    case 'disputed': {
      const actor = attemptIn(history, standing.by)?.actor;
      const person =
        actor?.class === 'human' ? personLabel(t, actor.details.actorId, viewer) : undefined;

      return (
        <FindingLine
          lead={
            actor?.class === 'agent'
              ? t('workflowExecution.findings.state.agentDisagrees')
              : person === undefined
                ? t('workflowExecution.findings.state.disputed')
                : person === t('workflowExecution.actor.you')
                  ? t('workflowExecution.findings.state.youDisagree')
                  : t('workflowExecution.findings.state.personDisagrees', { actor: person })
          }
          leadClassName="text-status-attention"
          source={standing.text}
        />
      );
    }
  }
}
