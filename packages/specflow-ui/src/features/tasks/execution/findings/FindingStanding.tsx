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
  brief = false,
}: {
  readonly source: string;
  /** At most two lines of the first paragraph: a list's row. */
  readonly brief?: boolean;
  /** `sm` in a dialog, where the title and the fields lead. */
  readonly size?: 'md' | 'sm';
}) {
  const labels = useMarkdownLabels();

  return (
    <MarkdownDocument
      source={brief ? source.trim().split(/\n\s*\n/u, 1)[0]! : source}
      labels={labels}
      headingOffset={3}
      relativeHeadings
      textSize="compact"
      headingSize="compact"
      className={cn(
        // The clamp cuts at the line box, and a code frame is taller: here code is its font only.
        brief &&
          'line-clamp-2 [overflow-wrap:anywhere] [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0',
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
 * it was left open, and what was said last follows in the details.
 */
export function FindingStanding({
  finding,
  ended = false,
  full = false,
  history,
}: {
  readonly finding: Finding;
  readonly ended?: boolean;
  /** With what was said, in full; without it, only the state. */
  readonly full?: boolean;
  /** Says who answered; until it is read, a dispute names nobody. */
  readonly history: WorkflowHistory | undefined;
}) {
  const { t } = useTranslation();
  if (!ended) {
    return <LastWord finding={finding} full={full} history={history} />;
  }

  return (
    <>
      <FindingLine lead={t('workflowExecution.findings.state.ended')} />
      {full && findingStandingOf(finding).kind !== 'waiting' ? (
        <LastWord finding={finding} full history={history} />
      ) : null}
    </>
  );
}

function LastWord({
  finding,
  full,
  history,
}: {
  readonly finding: Finding;
  readonly full: boolean;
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
          source={full ? standing.text : undefined}
        />
      );
    case 'not-fixed':
      return (
        <FindingLine
          lead={t('workflowExecution.findings.state.notFixed')}
          leadClassName="text-status-attention"
          source={full ? standing.text : undefined}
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
          source={full ? standing.text : undefined}
        />
      );
    }
  }
}
