import { useTranslation } from 'react-i18next';
import {
  MarkdownDocument,
  cn,
  type MarkdownDocumentImageProps,
  type MarkdownDocumentLinkProps,
} from '@nevo/ui';
import type { Finding, FindingAnswer } from '@nevo/specflow-contracts/workflow';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import { formatWhen, isViewer, personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import { wordsAbout, type FindingWord } from './answersModel';
import { briefTextOf } from './briefText';
import { answeredDisputeOf, findingStandingOf } from './findingsModel';

/**
 * A row's text (`briefTextOf`) in at most two lines. The clamp cuts at the line box, and a code frame
 * is taller: here code is its font only.
 */
const CLAMPED =
  'line-clamp-2 [overflow-wrap:anywhere] [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0';

/** In a row a link is its text, so the cut-off part never takes the focus, and an image its name. */
const PLAIN = {
  renderLink: ({ children }: MarkdownDocumentLinkProps) => <>{children}</>,
  renderImage: ({ alt }: MarkdownDocumentImageProps) => alt,
};

/** The problem itself, as its author wrote it: the first paragraph leads, the rest is its detail. */
export function FindingText({
  source,
  size = 'md',
  brief = false,
}: {
  readonly source: string;
  /** At most two lines of its start: a list's row. */
  readonly brief?: boolean;
  /** `sm` in a dialog, where the title and the fields lead. */
  readonly size?: 'md' | 'sm';
}) {
  const labels = useMarkdownLabels();

  return (
    <MarkdownDocument
      source={brief ? briefTextOf(source) : source}
      {...(brief ? PLAIN : {})}
      labels={labels}
      headingOffset={3}
      relativeHeadings
      textSize="compact"
      headingSize="compact"
      className={cn(
        brief && CLAMPED,
        '[&>p:first-child]:text-content-primary',
        size === 'md' && '[&>p:first-child]:text-body-md [&>p:first-child]:font-medium',
      )}
    />
  );
}

/**
 * "Not fixed yet: The first request keeps it." The text follows its lead on the same line; who said
 * it and when come between them, without the lead's colour. `brief`: the lead with the start of the
 * text, in at most two lines together.
 */
export function FindingLine({
  lead,
  leadClassName,
  said,
  source,
  brief = false,
}: {
  readonly lead: string;
  readonly leadClassName?: string | undefined;
  readonly said?: string | undefined;
  readonly source?: string | undefined;
  readonly brief?: boolean;
}) {
  const labels = useMarkdownLabels();
  const text = source && brief ? briefTextOf(source) : source;
  const colon = text ? ': ' : '';

  return (
    <div
      className={cn(
        'min-w-0 text-body-sm text-content-secondary [overflow-wrap:anywhere]',
        brief && CLAMPED,
      )}
    >
      <span className={cn(leadClassName)}>{said ? lead : `${lead}${colon}`}</span>
      {said ? <span>{` · ${said}${colon}`}</span> : null}
      {text ? (
        <MarkdownDocument
          source={text}
          {...(brief ? PLAIN : {})}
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
 * Where an open finding stands: who said what last, briefly and with a dispute that a check answered
 * since, or in full with all that was said before. Once the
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
  /** All that was said, in full; without it, the newest word in at most two lines. */
  readonly full?: boolean;
}) {
  const { t } = useTranslation();
  const dispute = answeredDisputeOf(finding);
  const said = !ended || (full && findingStandingOf(finding).kind !== 'waiting');

  return (
    <>
      {ended ? <FindingLine lead={t('workflowExecution.findings.state.ended')} /> : null}
      {said ? <LastWord finding={finding} full={full} /> : null}
      {said && full ? <EarlierWords words={wordsAbout(finding).slice(1)} /> : null}
      {said && !full && dispute ? <DisputedLine answer={dispute} /> : null}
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
          source={standing.text}
          brief={!full}
        />
      );
    default:
      return <AnswerLine answer={standing.answer} full={full} />;
  }
}

/** Who gave an answer, as its texts name them. */
function useAnswerer({ actor }: FindingAnswer) {
  const { t } = useTranslation();
  const viewer = useViewer();

  return {
    by:
      actor.class === 'agent'
        ? ('agent' as const)
        : isViewer(actor.details.actorId, viewer)
          ? ('you' as const)
          : ('person' as const),
    name: {
      actor: actor.class === 'human' ? personLabel(t, actor.details.actorId, viewer) : undefined,
    },
  };
}

/** That an answer disputes the finding, without its reason. */
function DisputedLine({ answer }: { readonly answer: FindingAnswer }) {
  const { t } = useTranslation();
  const { by, name } = useAnswerer(answer);

  return (
    <FindingLine
      lead={t(`workflowExecution.findings.state.disputed.${by}`, name)}
      leadClassName="text-status-attention"
    />
  );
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
  const { by, name } = useAnswerer(answer);
  const at = formatWhen(t, answer.at, i18n.language, { timeOnlyToday: true });
  const source = answer.text;
  if (answer.kind === 'disputed') {
    return (
      <FindingLine
        lead={t(`workflowExecution.findings.state.disputed.${by}`, name)}
        leadClassName={earlier ? undefined : 'text-status-attention'}
        said={at}
        source={source}
        brief={!full}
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
      brief={!full}
    />
  );
}
