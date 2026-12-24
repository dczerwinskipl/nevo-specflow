import type {
  Finding,
  FindingAnswer,
  PriorAttempt,
  StepContext,
  UnconfirmedFindings,
} from '@nevo/specflow-engine';
import { judgingResults } from '@nevo/specflow-engine';

import { boundedText, flat, listLines, neutralise, oneLine, untrustedList } from './text';

/** The open findings shown inline (characters): whole entries, then a count with the full read. */
export const BRIEF_FINDINGS_BUDGET = 12_000;
/** A finding's text shown inline (characters); longer is cut with its length and the full read. */
export const BRIEF_FINDING_TEXT_BUDGET = 1500;
/** An answer to a finding, or a remark that keeps it open, shown inline (characters). */
export const BRIEF_FINDING_REPLY_BUDGET = 700;
/** The findings a sentence of the guidance names by id; the rest are counted. */
export const BRIEF_FINDING_IDS_SHOWN = 20;
/** The latest remarks of one finding shown; the rest are counted. */
export const BRIEF_FINDING_REMARKS_SHOWN = 3;

type Transitions = StepContext['finish']['transitions'];

/**
 * Whether the step judges work another step did, and the results that send it back, read from the
 * step's results (`judgingResults`), never from its name. The step may judge while its results do not
 * say which one sends the work back (`failing` is empty).
 */
export function judgementOf(context: StepContext): {
  readonly judges: boolean;
  readonly passing: Transitions;
  readonly failing: Transitions;
} {
  const { transitions } = context.finish;
  const judged = judgingResults(transitions);

  return {
    judges: judged !== undefined,
    passing: judged?.passing ?? [],
    failing: (judged?.failing ?? []).filter((transition) => transition.result !== undefined),
  };
}

/** The open findings by who may close them: the ones this step raised, and those of other steps. */
function openByOwner(context: StepContext): {
  readonly own: readonly Finding[];
  readonly others: readonly Finding[];
} {
  const open = context.findings?.open ?? [];

  return {
    own: open.filter((finding) => finding.step === context.step.id),
    others: open.filter((finding) => finding.step !== context.step.id),
  };
}

/**
 * The owner's answer where the finding stands now: nobody answered after them, and the step that raised
 * it has not looked at it since.
 */
function ownersAnswer(finding: Finding): FindingAnswer | undefined {
  const answer = finding.answers.at(-1);

  return answer?.actor.class === 'human' &&
    answer.sequence > (finding.remarks.at(-1)?.sequence ?? 0)
    ? answer
    : undefined;
}

/** The routing table's rows about findings; `failing`: the results that send the work back, named. */
export function findingRows(
  context: StepContext,
  judges: boolean,
  failing: string | undefined,
): (readonly [have: string, how: string, then: string])[] {
  const { own, others } = openByOwner(context);

  return [
    ...(judges
      ? [
          [
            'A finding about the work this step judges',
            'A new entry in `--findings-file`: place, severity, text with the expected fix',
            `When it is blocking, finish with ${failing ?? 'the result that sends the work back'}; a minor one alone does not require it`,
          ] as const,
        ]
      : []),
    ...(own.length > 0
      ? [
          [
            'A verdict on an open finding this step raised',
            '`verified`, `rejected` or `still-open` with its id in `--findings-file`',
            'Finish',
          ] as const,
        ]
      : []),
    ...(others.length > 0
      ? [
          [
            'An answer to an open finding another step raised',
            '`addressed` or `disputed` with its id in `--findings-file`',
            'Finish; you cannot close it',
          ] as const,
        ]
      : []),
  ];
}

const attemptOf = (entry: { readonly step: string; readonly attempt: number }): string =>
  `${oneLine(entry.step)}, attempt ${String(entry.attempt)}`;

/** Who gave the answer, where and when. */
function answerSource(answer: FindingAnswer): string {
  const { actor } = answer;
  const author =
    actor.class === 'human'
      ? 'the owner'
      : `an agent, ${oneLine(actor.details.providerTitle ?? actor.details.provider)}`;

  return `by ${author} (${attemptOf(answer)}, ${answer.at})`;
}

/** One open finding whole, or with its long texts cut: never left out without being counted. */
function findingEntry(finding: Finding, fullRead: string): string {
  const answer = finding.answers.at(-1);
  // What the owner said stays visible when an agent answered after them.
  const earlier = finding.answers.findLast(({ actor }) => actor.class === 'human');
  const answers = [
    ...(earlier && earlier !== answer ? [{ answer: earlier, label: 'Earlier answer' }] : []),
    ...(answer ? [{ answer, label: 'Last answer' }] : []),
  ];
  const remarks = finding.remarks.slice(-BRIEF_FINDING_REMARKS_SHOWN);
  const more = finding.remarks.length - remarks.length;
  const reply = (text: string) => boundedText(text, BRIEF_FINDING_REPLY_BUDGET, fullRead);

  return [
    `- ${finding.id} (${finding.severity}, raised by ${attemptOf(finding)}) at ${neutralise(flat(finding.place))}`,
    `  ${boundedText(finding.text, BRIEF_FINDING_TEXT_BUDGET, fullRead)}`,
    ...(more > 0 ? [`  ${String(more)} earlier remarks, not shown here: ${fullRead}`] : []),
    ...(answer ? [] : ['  Last answer: no answer']),
    ...[
      ...answers.map(({ answer: said, label }) => ({
        sequence: said.sequence,
        line: `  ${label}, ${said.kind} ${answerSource(said)}${said.text !== undefined ? `: ${reply(said.text)}` : ', without a note'}`,
      })),
      ...remarks.map((remark) => ({
        sequence: remark.sequence,
        line: `  Still open (${attemptOf(remark)}): ${reply(remark.text)}`,
      })),
    ]
      .sort((left, right) => left.sequence - right.sequence)
      .map(({ line }) => line),
  ].join('\n');
}

/** The finding of another step the example answers: one still to answer, else a fix of the owner's. */
function example(toAnswer: Finding | undefined, fixedByOwner: Finding | undefined) {
  return toAnswer
    ? ({ id: toAnswer.id, change: 'addressed' } as const)
    : fixedByOwner && ({ id: fixedByOwner.id, change: 'disputed' } as const);
}

/** The ids of at most {@link BRIEF_FINDING_IDS_SHOWN} findings, then how many more there are. */
function idsOf(findings: readonly { readonly id: string }[], fullRead: string): string {
  const more = findings.length - BRIEF_FINDING_IDS_SHOWN;
  const ids = findings.slice(0, BRIEF_FINDING_IDS_SHOWN).map(({ id }) => id);

  return `${ids.join(', ')}${more > 0 ? ` and ${String(more)} more, which ${fullRead} lists` : ''}`;
}

/** The entries the file may hold for this attempt, as an example. */
function fileFormat(
  mayRaise: boolean,
  own: Finding | undefined,
  others: { readonly id: string; readonly change: 'addressed' | 'disputed' } | undefined,
): string[] {
  return [
    'Pass your entries with `--findings-file <file>`: one YAML (or JSON) list, one entry per finding. A finding you have nothing to say about stays as it is. For example:',
    '```yaml',
    ...(mayRaise
      ? [
          '- place: src/export.ts:42',
          '  severity: blocking   # or minor',
          '  text: What is wrong, why it matters and the fix you expect.',
        ]
      : []),
    ...(own
      ? [
          `- id: ${own.id}`,
          '  verified: How you checked that it is solved.   # or rejected, still-open',
        ]
      : []),
    ...(others
      ? [
          `- id: ${others.id}`,
          others.change === 'addressed'
            ? '  addressed: What you changed.   # or disputed, with the reason'
            : '  disputed: Why the fix does not hold any more.',
        ]
      : []),
    '```',
  ];
}

/**
 * The latest change of any open finding, shown or not. An agent starts only after the attempts before it
 * ended, so a step and number name everything that attempt said: the text of the section differs after
 * each change, also of a finding that did not fit in the list.
 */
function lastChange(open: readonly Finding[]): string {
  const [latest] = open
    .flatMap((finding) => [finding, ...finding.answers, ...finding.remarks])
    .sort((left, right) => right.sequence - left.sequence);

  return latest ? ` Last change of an open one: ${attemptOf(latest)}.` : '';
}

/**
 * The open findings of the run and how many are closed (ADR 0040, `findings`). Nothing for a run
 * without any. What this attempt does about them is {@link renderFindingsHandling}, sent every Turn;
 * this list is sent again only when it changed.
 */
export function renderFindings(context: StepContext, command: string): string[] {
  const { findings } = context;
  if (!findings) {
    return [];
  }

  const { open, closed } = findings;
  const fullRead = `\`${command}\``;
  const blocking = open.filter((finding) => finding.severity === 'blocking').length;

  return [
    '## Findings',
    `Open in this run: ${String(open.length)} (${String(blocking)} blocking). Closed: ${String(closed.verified)} verified, ${String(closed.rejected)} rejected, ${String(closed['risk-accepted'])} with the risk accepted by the owner.${lastChange(open)} ${fullRead} lists them all.`,
    ...(open.length > 0
      ? [
          untrustedList(
            'findings',
            open.map((finding) => findingEntry(finding, fullRead)),
            (shown) => `${fullRead} (${String(Math.max(0, blocking - shown))} of them blocking)`,
            0,
            BRIEF_FINDINGS_BUDGET,
          ),
        ]
      : []),
  ];
}

/**
 * What this attempt does about findings, and the format of its entries (`findings-handling`). It
 * follows from the step's results and from who raised the findings. The results cannot tell a step
 * that reviews from one that does the work and may send it back, so the text never forbids a
 * correction and asks for a review only of what the step judges. A step that raised findings before
 * concentrates on them and their corrections, free to report anything else and to review everything
 * again. No text implies a pass from closed findings. Nothing for a step that judges no work while no
 * finding is open and none was lost with a rejected result or a refused finish.
 */
export function renderFindingsHandling(context: StepContext, command: string): string[] {
  const { findings } = context;
  const { judges, passing } = judgementOf(context);
  const { own, others } = openByOwner(context);
  const fixedByOwner = others.filter((finding) => ownersAnswer(finding)?.kind === 'addressed');
  const disputedByOwner = others.filter((finding) => ownersAnswer(finding)?.kind === 'disputed');
  const toAnswer = others.filter((finding) => ownersAnswer(finding) === undefined);
  const rejected = context.previousAttempt?.rejectedFindings ?? [];
  const unconfirmed = (context.unconfirmedFindings ?? []).reduce(
    (count, attempt) => count + attempt.findings.length,
    0,
  );
  if (!judges && own.length + others.length + rejected.length + unconfirmed === 0) {
    return [];
  }

  const fullRead = `\`${command}\``;
  const recheck = judges && findings?.raisedHere === true;

  return [
    '## Handling findings',
    ...(rejected.length > 0
      ? [
          `The owner rejected the result of this step's previous attempt, so what it said about findings is not in effect: ${idsOf(rejected, 'the previous attempt in the step context')}. Its entries are in "This step's previous attempt". Pass again, with this finish, what still holds: a new finding without its old id.`,
        ]
      : []),
    ...(unconfirmed > 0
      ? [
          `Earlier attempts of this step left ${String(unconfirmed)} ${unconfirmed === 1 ? 'entry' : 'entries'} about findings that never took effect ("${UNCONFIRMED_FINDINGS_TITLE}"). Check each one against the work as it is now. Pass, with this finish, what you confirm yourself; leave out the rest.`,
        ]
      : []),
    ...(fixedByOwner.length > 0
      ? [
          `Already reported fixed by the owner: ${idsOf(fixedByOwner, fullRead)}. Do not fix them again and keep the owner's changes; the step that raised them verifies them. Only when a fix does not hold, for example because a later change brought the problem back, answer \`disputed\` with the reason. You cannot change or remove the owner's answer.`,
        ]
      : []),
    ...(disputedByOwner.length > 0
      ? [
          `Disputed by the owner: ${idsOf(disputedByOwner, fullRead)}. Do not change the work because of them; the step that raised them, or the owner, settles them.`,
        ]
      : []),
    ...(toAnswer.length > 0
      ? [
          `Raised by another step: ${idsOf(toAnswer, fullRead)}. ${
            judges
              ? 'If this step changes that work, fix each one and answer `addressed`; otherwise leave it, or answer `disputed` with the reason when it is wrong.'
              : 'Fix each one and answer `addressed`, or answer `disputed` with the reason when it is wrong or should not be fixed here.'
          } You cannot close it: the step that raised it, or the owner, does. Without an answer it stays open and is shown as "no answer".`,
        ]
      : []),
    ...(recheck
      ? [
          'This step reported findings before. By default concentrate on the open ones with their answers, and on what the corrections could have broken. Report every real problem you find as a new finding, inside or outside the corrected area, blocking or minor. Review everything again when that is justified, for example when the change touches security, public contracts or architecture; then say in the feedback that you did and why.',
          ...(own.length > 0
            ? [
                `Give each open finding of this step (${idsOf(own, fullRead)}) a verdict: \`verified\`, \`rejected\` with the reason, or \`still-open\` with what is missing.`,
              ]
            : []),
        ]
      : judges
        ? [
            'If this step judges work another step did, review all of it and report all findings now, in one finish, so that they are corrected together. Say in the feedback what you did not cover.',
          ]
        : own.length > 0
          ? [
              `Raised by this step: ${idsOf(own, fullRead)}. Mark each one you checked \`verified\`, \`rejected\` with the reason, or \`still-open\` with what is missing.`,
            ]
          : []),
    ...(judges
      ? [
          'That no finding is open does not mean the work passes: give your own verdict on the whole result. You may send the work back with no earlier finding open: raise a new one, or explain it in the feedback.',
        ]
      : []),
    ...(passing.length > 0
      ? [
          `A finish with ${passing.map((transition) => (transition.result !== undefined ? `\`--result ${oneLine(transition.result)}\`` : 'no `--result`')).join(' or ')} is refused while a blocking finding this step raised is open. Only the owner accepts the risk of a finding.`,
        ]
      : []),
    ...fileFormat(
      judges || rejected.length + unconfirmed > 0,
      own[0],
      example(toAnswer[0], fixedByOwner[0]),
    ),
  ];
}

/** The entries of a rejected result, and those of refused finishes, shown inline (characters each). */
export const BRIEF_REJECTED_FINDINGS_BUDGET = 4000;

/**
 * What a rejected result said about findings, as fields inside the fence of its attempt: whole entries
 * up to {@link BRIEF_REJECTED_FINDINGS_BUDGET}, then a count with the read that prints all of them.
 */
export function rejectedFindingLines(attempt: PriorAttempt, fullRead: string): string[] {
  const rejected = attempt.rejectedFindings ?? [];

  return rejected.length === 0
    ? []
    : [
        `Findings of this rejected result, not in effect (${String(rejected.length)}):`,
        ...listLines(
          rejected.map((entry) => `- ${ineffectiveEntry(entry, fullRead)}`),
          fullRead,
          0,
          BRIEF_REJECTED_FINDINGS_BUDGET,
        ),
      ];
}

/** An entry that is not in effect, bounded: a new finding (with the id it had, if any) or a change. */
function ineffectiveEntry(
  entry:
    NonNullable<PriorAttempt['rejectedFindings']>[number] | UnconfirmedFindings['findings'][number],
  fullRead: string,
): string {
  const text = boundedText(entry.text, BRIEF_FINDING_REPLY_BUDGET, fullRead);
  if (entry.change !== 'raised') {
    return `${entry.id} ${entry.change}: ${text}`;
  }

  const id = 'id' in entry ? ` (it was ${entry.id})` : '';

  return `new, ${entry.severity}, at ${neutralise(flat(entry.place))}${id}: ${text}`;
}

export const UNCONFIRMED_FINDINGS_TITLE = 'Unconfirmed findings of earlier attempts';

const ENDED_WORDS: Readonly<Record<UnconfirmedFindings['ended'], string>> = {
  interrupted: 'was interrupted',
  'taken-over': 'was taken over by the owner',
  returned: 'was returned by the owner',
};

const REFUSED_WORDS: Readonly<Record<UnconfirmedFindings['refused'], string>> = {
  'owner-rejected': 'the owner rejected its finish',
  'attempt-ended': 'it ended before its finish was decided',
  'not-accepted': 'SpecFlow refused its finish',
};

/**
 * What the refused finishes of the step's earlier attempts said about findings (ADR 0040,
 * `unconfirmed-findings`): observations of those attempts, apart from the findings of the run. Every
 * line names its attempt, how it ended and why its finish never took effect. Bounded like the entries
 * of a rejected result.
 */
export function renderUnconfirmedFindings(context: StepContext, fullRead: string): string[] {
  const attempts = context.unconfirmedFindings ?? [];
  if (attempts.length === 0) {
    return [];
  }

  return [
    `## ${UNCONFIRMED_FINDINGS_TITLE}`,
    'Earlier attempts of this step ended without a result and wrote these in a finish that never took effect. They are observations nobody confirmed, not findings of the run, and they change nothing.',
    untrustedList(
      'findings.unconfirmed',
      attempts.flatMap((attempt) =>
        attempt.findings.map(
          (entry) =>
            `- attempt ${String(attempt.attempt)} (${ENDED_WORDS[attempt.ended]}; ${REFUSED_WORDS[attempt.refused]}): ${ineffectiveEntry(entry, fullRead)}`,
        ),
      ),
      fullRead,
      0,
      BRIEF_REJECTED_FINDINGS_BUDGET,
    ),
  ];
}
