import { useTranslation } from 'react-i18next';
import { MarkdownDocument, cn } from '@nevo/ui';
import type { Finding, FindingAnswer } from '@nevo/specflow-contracts/workflow';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import { formatWhen, isViewer, personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { wordsAbout, type FindingWord } from './answersModel';
import { findingStandingOf } from './findingsModel';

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

/**
 * "Not fixed yet: The first request keeps it." The text follows its lead on the same line; who said
 * it and when come between them, without the lead's colour.
 */
export function FindingLine({
  lead,
  leadClassName,
  said,
  source,
}: {
  readonly lead: string;
  readonly leadClassName?: string | undefined;
  readonly said?: string | undefined;
  readonly source?: string | undefined;
}) {
  const labels = useMarkdownLabels();
  const colon = source ? ': ' : '';

  return (
    <div className="min-w-0 text-body-sm text-content-secondary [overflow-wrap:anywhere]">
      <span className={cn(leadClassName)}>{said ? lead : `${lead}${colon}`}</span>
      {said ? <span>{` · ${said}${colon}`}</span> : null}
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
 * Where an open finding stands: who said what last, and in full also all that was said before. Once the
 * workflow ended nobody answers any more: it was left open, and what was said last follows in the
 * details.
 */
export function FindingStanding({
  finding,
  ended = false,
  full = false,
}: {
  readonly finding: Finding;
  readonly ended?: boolean;
  /** With what was said, in full; without it, only the state. */
  readonly full?: boolean;
}) {
  const { t } = useTranslation();
  const said = !ended || (full && findingStandingOf(finding).kind !== 'waiting');

  return (
    <>
      {ended ? <FindingLine lead={t('workflowExecution.findings.state.ended')} /> : null}
      {said ? <LastWord finding={finding} full={full} /> : null}
      {said && full ? <EarlierWords words={wordsAbout(finding).slice(1)} /> : null}
    </>
  );
}

/** What something was said after, in full. */
export function EarlierWords({ words }: { readonly words: readonly FindingWord[] }) {
  const { t } = useTranslation();

  return (
    <>
      {words.map((word, index) =>
        'kind' in word ? (
          <AnswerLine key={index} answer={word} full earlier />
        ) : (
          <FindingLine
            key={index}
            lead={t('workflowExecution.findings.state.keptOpen')}
            source={word.text}
          />
        ),
      )}
    </>
  );
}

function LastWord({ finding, full }: { readonly finding: Finding; readonly full: boolean }) {
  const { t } = useTranslation();
  const standing = findingStandingOf(finding);
  switch (standing.kind) {
    case 'waiting':
      return <FindingLine lead={t('workflowExecution.findings.state.waiting')} />;
    case 'not-fixed':
      return (
        <FindingLine
          lead={t('workflowExecution.findings.state.notFixed')}
          leadClassName="text-status-attention"
          source={full ? standing.text : undefined}
        />
      );
    default:
      return <AnswerLine answer={standing.answer} full={full} />;
  }
}

/** One answer: what it says, who gave it and when. `earlier`: something was said after it. */
function AnswerLine({
  answer,
  full,
  earlier = false,
}: {
  readonly answer: FindingAnswer;
  readonly full: boolean;
  readonly earlier?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const viewer = useViewer();
  const { actor } = answer;
  const by =
    actor.class === 'agent' ? 'agent' : isViewer(actor.details.actorId, viewer) ? 'you' : 'person';
  const name = {
    actor: actor.class === 'human' ? personLabel(t, actor.details.actorId, viewer) : undefined,
  };
  const at = formatWhen(t, answer.at, i18n.language, { timeOnlyToday: true });
  const source = full ? answer.text : undefined;
  if (answer.kind === 'disputed') {
    return (
      <FindingLine
        lead={t(`workflowExecution.findings.state.disputed.${by}`, name)}
        leadClassName={earlier ? undefined : 'text-status-attention'}
        said={at}
        source={source}
      />
    );
  }

  return earlier ? (
    <FindingLine
      lead={t(`workflowExecution.findings.state.fixed.${by}`, name)}
      said={at}
      source={source}
    />
  ) : (
    <FindingLine
      lead={t('workflowExecution.findings.state.reportedFixed')}
      said={`${t(`workflowExecution.findings.state.fixedBy.${by}`, name)}, ${at}`}
      source={source}
    />
  );
}
