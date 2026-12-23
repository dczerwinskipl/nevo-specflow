import type { Finding, StepContext } from '@nevo/specflow-engine';
import { judgingResults } from '@nevo/specflow-engine';

import { boundedText, flat, neutralise, oneLine, untrustedList } from './text';

/** The open findings shown inline (characters): whole entries, then a count with the full read. */
export const BRIEF_FINDINGS_BUDGET = 12_000;
/** A finding's text shown inline (characters); longer is cut with its length and the full read. */
export const BRIEF_FINDING_TEXT_BUDGET = 1500;
/** An answer to a finding, or a remark that keeps it open, shown inline (characters). */
export const BRIEF_FINDING_REPLY_BUDGET = 700;
/** The latest remarks of one finding shown; the rest are counted. */
export const BRIEF_FINDING_REMARKS_SHOWN = 3;

type Transitions = StepContext['finish']['transitions'];

/**
 * Whether the step judges work another step did, and the results that send it back, read from the
 * step's results (`judgingResults`), never from its name. When all of several results need feedback,
 * the step judges but its results do not say which one sends the work back (`failing` is empty).
 */
export function judgementOf(context: StepContext): {
  readonly judges: boolean;
  readonly passing: Transitions;
  readonly failing: Transitions;
} {
  const { transitions } = context.finish;
  const judged = judgingResults(transitions);
  const ordinary = transitions.filter((transition) => !transition.escalates);
  const undetermined =
    ordinary.length > 1 && ordinary.every((transition) => transition.feedback === 'required');

  return {
    judges: judged !== undefined || undetermined,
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
    ...(others.length > 0 && judges
      ? [
          [
            'A reason why an open finding of another step is wrong',
            '`disputed` with its id in `--findings-file`',
            'Finish; you cannot close it',
          ] as const,
        ]
      : []),
    ...(others.length > 0 && !judges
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

/** One open finding whole, or with its long texts cut: never left out without being counted. */
function findingEntry(finding: Finding, fullRead: string): string {
  const answer = finding.answers.at(-1);
  const remarks = finding.remarks.slice(-BRIEF_FINDING_REMARKS_SHOWN);
  const more = finding.remarks.length - remarks.length;
  const reply = (text: string) => boundedText(text, BRIEF_FINDING_REPLY_BUDGET, fullRead);

  return [
    `- ${finding.id} (${finding.severity}, raised by ${attemptOf(finding)}) at ${neutralise(flat(finding.place))}`,
    `  ${boundedText(finding.text, BRIEF_FINDING_TEXT_BUDGET, fullRead)}`,
    ...(more > 0 ? [`  ${String(more)} earlier remarks, not shown here: ${fullRead}`] : []),
    ...(answer ? [] : ['  Last answer: no answer']),
    ...[
      ...(answer ? [{ ...answer, label: `Last answer, ${answer.kind}` }] : []),
      ...remarks.map((remark) => ({ ...remark, label: 'Still open' })),
    ]
      .sort((left, right) => left.sequence - right.sequence)
      .map((entry) => `  ${entry.label} (${attemptOf(entry)}): ${reply(entry.text)}`),
  ].join('\n');
}

const idsOf = (findings: readonly Finding[]): string => findings.map(({ id }) => id).join(', ');

/** The entries the file may hold for this attempt, as an example. */
function fileFormat(
  judges: boolean,
  own: Finding | undefined,
  others: Finding | undefined,
): string[] {
  return [
    'Pass your entries with `--findings-file <file>`: one YAML (or JSON) list, one entry per finding. A finding you have nothing to say about stays as it is. For example:',
    '```yaml',
    ...(judges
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
          judges
            ? '  disputed: Why the finding is wrong.'
            : '  addressed: What you changed.   # or disputed, with the reason',
        ]
      : []),
    '```',
  ];
}

/**
 * The findings of the run (ADR 0040, `findings`): every open one, how many are closed, and what this
 * attempt does about them. The guidance follows from the step's results and from who raised the
 * findings: a step that judges reports everything at once in its first attempt, and concentrates on
 * its findings and their corrections in a later one, free to report anything else and to review
 * everything again; every other step answers. No text implies a pass from closed findings. Nothing for a step that
 * judges no work while no finding is open.
 */
export function renderFindings(context: StepContext, command: string): string[] {
  const { findings } = context;
  const { judges, passing } = judgementOf(context);
  const open = findings?.open ?? [];
  if (!judges && open.length === 0) {
    return [];
  }

  const fullRead = `\`${command}\``;
  const { own, others } = openByOwner(context);
  const recheck = judges && findings?.raisedHere === true;
  const blocking = open.filter((finding) => finding.severity === 'blocking').length;

  return [
    '## Findings',
    ...(findings
      ? [
          `Open in this run: ${String(open.length)} (${String(blocking)} blocking). Closed: ${String(findings.closed.verified)} verified, ${String(findings.closed.rejected)} rejected, ${String(findings.closed['risk-accepted'])} with the risk accepted by the owner. ${fullRead} lists them all.`,
        ]
      : []),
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
    ...(others.length > 0 && judges
      ? [
          `Raised by another step: ${idsOf(others)}. They belong to that step and are shown for information: do not fix them here, and they need no answer from this step. You may answer \`disputed\` with the reason when one is wrong. You cannot close it: the step that raised it, or the owner, does.`,
        ]
      : []),
    ...(others.length > 0 && !judges
      ? [
          `Raised by another step: ${idsOf(others)}. Fix each one and answer \`addressed\`, or answer \`disputed\` with the reason when it is wrong or should not be fixed here. You cannot close it: the step that raised it, or the owner, does. Without an answer it stays open and is shown as "no answer".`,
        ]
      : []),
    ...(recheck
      ? [
          'This step reported findings before. By default concentrate on the open ones with their answers, and on what the corrections could have broken. Report every real problem you find as a new finding, inside or outside the corrected area, blocking or minor. Review everything again when that is justified, for example when the change touches security, public contracts or architecture; then say in the feedback that you did and why.',
          ...(own.length > 0
            ? [
                `Give each open finding of this step (${idsOf(own)}) a verdict: \`verified\`, \`rejected\` with the reason, or \`still-open\` with what is missing.`,
              ]
            : []),
        ]
      : judges
        ? [
            'Review everything this step judges and report all findings now, in one finish, so that they are corrected together. Say in the feedback what you did not cover.',
          ]
        : own.length > 0
          ? [
              `Raised by this step: ${idsOf(own)}. Mark each one you checked \`verified\`, \`rejected\` with the reason, or \`still-open\` with what is missing.`,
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
    ...fileFormat(judges, own[0], others[0]),
  ];
}
