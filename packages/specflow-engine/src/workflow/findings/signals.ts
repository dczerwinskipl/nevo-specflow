import type { FindingSignalThresholds, WorkflowDefinition } from '../definitions/model';
import { transitionVerdict } from '../definitions/finish-result';
import type { FindingDecision } from '../state/finding-decision';
import type { AttemptRecord, WorkflowRun } from '../state/model';
import { isResultInEffect, type Finding } from './fold';
import { findingMarksOf, recordedFindingsOf } from './model';

/** Applied for a threshold the workflow definition does not set (`findingSignals`). */
export const FINDING_SIGNAL_DEFAULTS: Required<FindingSignalThresholds> = {
  addressedRounds: 2,
  samePlaceRounds: 3,
  roundsWithoutProgress: 1,
  returnsToOwner: 3,
};

/** How many times one step may send the work back before it is left to the owner. */
export const returnsToOwner = (definition: WorkflowDefinition): number =>
  definition.annotations.findingSignals?.returnsToOwner ?? FINDING_SIGNAL_DEFAULTS.returnsToOwner;

/**
 * A pattern in the findings of a run that says another round of the same kind may not help. Computed,
 * never stored; it only informs the owner: it accepts nothing, lowers no standard and refuses no
 * start.
 *
 * - `still-open-after-fixes`: the finding is open although it was answered `addressed` before this
 *   many rounds of the step that raised it, also when a later answer disputed that fix;
 * - `same-place`: the step raised blocking findings at one place in this many rounds, and one of
 *   them is open;
 * - `no-progress`: the latest rounds of the step closed none of its blocking findings that were open
 *   before, and nobody reported a fix of one;
 * - `returned-repeatedly`: one step sent the work back this many times ({@link repeatedReturns}). It
 *   needs no finding.
 */
export interface FindingSignal {
  readonly kind: 'still-open-after-fixes' | 'same-place' | 'no-progress' | 'returned-repeatedly';
  /** The step whose findings repeat, or the one that sent the work back too often. */
  readonly step: string;
  /**
   * The findings the pattern is about, in the order they were raised. `returned-repeatedly`: the open
   * ones a fix was reported for before the last return; may be empty.
   */
  readonly findings: readonly string[];
  /** How many rounds show it. */
  readonly rounds: number;
  /** `same-place`: the place without its line. */
  readonly place?: string;
}

/** The part of a place before `:line` (`:12`, `:12-20`, `:12:3`); any other text as it is. */
export const placeWithoutLine = (place: string): string =>
  place.replace(/(?::\d+(?:-\d+)?)+$/u, '');

/**
 * The rounds of a step: its attempts whose result took effect and did not escalate. An interrupted
 * or failed attempt, one whose result was rejected, and a suspension judged nothing.
 */
function roundsOf(
  definition: WorkflowDefinition,
  run: Pick<WorkflowRun, 'attempts'>,
  step: string,
): AttemptRecord[] {
  const transitions = definition.steps.find((candidate) => candidate.id === step)?.transitions;
  const escalating = new Set<string>(
    transitions?.flatMap((transition) =>
      'escalate' in transition.annotations && transition.annotations.escalate
        ? [transition.id]
        : [],
    ),
  );

  return run.attempts.filter(
    (record) =>
      record.step === step &&
      isResultInEffect(record) &&
      record.outcome?.kind === 'transition' &&
      !escalating.has(record.outcome.transition),
  );
}

/** The patterns in the findings, by the step that raised them and then by kind. Pure. */
export function findingSignals(
  definition: WorkflowDefinition,
  run: Pick<WorkflowRun, 'attempts'>,
  findings: readonly Finding[],
): FindingSignal[] {
  const thresholds = { ...FINDING_SIGNAL_DEFAULTS, ...definition.annotations.findingSignals };
  const steps = [...new Set(findings.map((finding) => finding.step))];

  return steps.flatMap((step) => {
    const raised = findings.filter((finding) => finding.step === step);
    const rounds = roundsOf(definition, run, step);

    return [
      ...stillOpenAfterFixes(step, raised, rounds, thresholds.addressedRounds),
      ...samePlace(step, raised, thresholds.samePlaceRounds),
      ...withoutProgress(step, run, raised, rounds, thresholds.roundsWithoutProgress),
    ];
  });
}

/**
 * The step whose results sent the work back too often, counted for each step by itself since the last
 * of: a result of that step that passed the work, a return by the owner, a decision of the owner about
 * a finding. A pass of another step ends no count: otherwise work that one step always passes and a
 * later one always returns would go round without end. Of several such steps, the one that returned
 * last. Only while the run waits for the next start right after any return, so it is over as soon as
 * the next step has a result, and one more round is possible by a start of the owner. The definition's
 * verdicts say what a result does, never its name.
 */
export function repeatedReturns(
  definition: WorkflowDefinition,
  run: Pick<WorkflowRun, 'attempts' | 'returns' | 'position'>,
  findings: readonly Finding[],
  decisions: readonly FindingDecision[],
): FindingSignal | undefined {
  if (run.position.state !== 'ready') {
    return undefined;
  }

  const settled = Math.max(
    0,
    ...run.returns.map((entry) => entry.sequence),
    ...decisions.map((decision) => decision.after),
  );
  const last = lastReturn(definition, run);
  if (!last || last !== run.attempts.findLast(isResultInEffect)) {
    return undefined;
  }

  const returnsOf = new Map<string, number>();
  for (const record of run.attempts) {
    if (record.sequence <= settled || !isResultInEffect(record)) {
      continue;
    }

    const verdict = verdictOf(definition, record);
    if (verdict !== undefined) {
      const count = returnsOf.get(record.step) ?? 0;
      // Set anew, so that the steps stay in the order of their last verdict.
      returnsOf.delete(record.step);
      returnsOf.set(record.step, verdict === 'returns' ? count + 1 : 0);
    }
  }

  const reached = [...returnsOf].findLast(([, count]) => count >= returnsToOwner(definition));
  if (reached === undefined) {
    return undefined;
  }

  const [step, rounds] = reached;

  return {
    kind: 'returned-repeatedly',
    step,
    findings: findings
      .filter(
        (finding) =>
          isOpen(finding) &&
          finding.answers.some(
            (answer) => answer.kind === 'addressed' && answer.sequence < last.sequence,
          ),
      )
      .map(({ id }) => id),
    rounds,
  };
}

function verdictOf(definition: WorkflowDefinition, record: AttemptRecord) {
  const step = definition.steps.find((candidate) => candidate.id === record.step);

  return step && record.outcome?.kind === 'transition'
    ? transitionVerdict(step, { id: record.outcome.transition })
    : undefined;
}

/** The attempt whose result in effect sent the work back last. */
export const lastReturn = (
  definition: WorkflowDefinition,
  run: Pick<WorkflowRun, 'attempts'>,
): AttemptRecord | undefined =>
  run.attempts.findLast(
    (record) => isResultInEffect(record) && verdictOf(definition, record) === 'returns',
  );

const isOpen = (finding: Finding): boolean => finding.state === 'open';

/** Each open finding that was answered `addressed` before at least `threshold` later rounds. */
function stillOpenAfterFixes(
  step: string,
  raised: readonly Finding[],
  rounds: readonly AttemptRecord[],
  threshold: number,
): FindingSignal[] {
  return raised.filter(isOpen).flatMap((finding) => {
    const failed = rounds.filter((round, index) => {
      const before = Math.max(finding.sequence, rounds[index - 1]?.sequence ?? 0);

      return finding.answers.some(
        (answer) =>
          answer.kind === 'addressed' &&
          answer.sequence > before &&
          answer.sequence < round.sequence,
      );
    }).length;

    return failed >= threshold
      ? [{ kind: 'still-open-after-fixes', step, findings: [finding.id], rounds: failed } as const]
      : [];
  });
}

/** Each place with blocking findings of at least `threshold` rounds, one of them open. */
function samePlace(step: string, raised: readonly Finding[], threshold: number): FindingSignal[] {
  const places = new Map<string, Finding[]>();
  for (const finding of raised) {
    // A finding that turned out to be wrong says nothing about the place.
    if (finding.severity === 'blocking' && finding.state !== 'rejected') {
      const place = placeWithoutLine(finding.place);
      places.set(place, [...(places.get(place) ?? []), finding]);
    }
  }

  return [...places].flatMap(([place, found]) => {
    const rounds = new Set(found.map((finding) => finding.sequence)).size;

    return rounds >= threshold && found.some(isOpen)
      ? [{ kind: 'same-place', step, findings: found.map(({ id }) => id), rounds, place } as const]
      : [];
  });
}

/**
 * The latest rounds without progress, when at least `threshold`. Only the step's blocking findings
 * that were open before the round count: it is one when none of them was closed and none was answered
 * `addressed` since the round before. A dispute alone, and anything said about a minor finding, is not
 * progress. A finding the round raised itself is not judged by it: nobody could answer it yet.
 *
 * A person's finished attempt of another step that says nothing about findings, neither in its result
 * nor in an answer saved before, ends the count: what they corrected is unknown, never "nothing". Not
 * when a blocking finding of the step was disputed in the same interval: then somebody did say where it
 * stands, and the person may have worked on something else. The same events after the latest round end the signal.
 */
function withoutProgress(
  step: string,
  run: Pick<WorkflowRun, 'attempts'>,
  raised: readonly Finding[],
  rounds: readonly AttemptRecord[],
  threshold: number,
): FindingSignal[] {
  const disputed = (from: number, until: number): boolean =>
    raised.some(
      (finding) =>
        finding.severity === 'blocking' &&
        finding.answers.some(
          (answer) =>
            answer.kind === 'disputed' && answer.sequence > from && answer.sequence < until,
        ),
    );
  const workedByHand = (from: number, until: number): boolean =>
    !disputed(from, until) &&
    run.attempts.some(
      (record) =>
        record.sequence > from &&
        record.sequence < until &&
        record.step !== step &&
        record.actor?.class === 'human' &&
        isResultInEffect(record) &&
        recordedFindingsOf(record).length === 0 &&
        findingMarksOf(record).length === 0,
    );
  /** A blocking finding open before was closed or reported fixed after round `from`, up to `until`. */
  const progressed = (from: number, until: number): boolean =>
    raised.some((finding) => {
      if (finding.severity !== 'blocking' || finding.sequence > from) {
        return false;
      }

      const by = finding.closed?.by;

      return (
        (by?.kind === 'attempt' && by.sequence > from && by.sequence <= until) ||
        // Decided once the entry `after` had ended: `from` itself is after that round, and a decision
        // made while round `until` was in progress belongs to it.
        (by?.kind === 'owner' && by.after >= from && by.after < until) ||
        finding.answers.some(
          (answer) =>
            answer.kind === 'addressed' && answer.sequence > from && answer.sequence <= until,
        )
      );
    });

  let count = 0;
  let until = Number.POSITIVE_INFINITY;
  let stuck: readonly Finding[] = [];
  for (let index = rounds.length - 1; index >= 1; index -= 1) {
    const before = rounds[index - 1]!.sequence;
    const open = raised.filter(
      (finding) => finding.severity === 'blocking' && isOpen(finding) && finding.sequence <= before,
    );
    if (open.length === 0 || progressed(before, until) || workedByHand(before, until)) {
      break;
    }

    stuck = count === 0 ? open : stuck;
    count += 1;
    until = before;
  }

  return count >= threshold && count > 0
    ? [{ kind: 'no-progress', step, findings: stuck.map(({ id }) => id), rounds: count }]
    : [];
}

const listed = (ids: readonly string[]): string =>
  ids.length > 5 ? `${ids.slice(0, 5).join(', ')} (+${String(ids.length - 5)})` : ids.join(', ');

/** What repeats, in one English sentence (CLI and attention `message`). */
export function describeFindingSignal(signal: FindingSignal): string {
  const { kind, step, findings, rounds } = signal;
  switch (kind) {
    case 'still-open-after-fixes':
      return `Finding ${findings[0]!} is still open after ${String(rounds)} rounds of "${step}" that followed a reported fix.`;
    case 'same-place':
      return `"${step}" raised blocking findings at ${signal.place ?? ''} in ${String(rounds)} rounds: ${listed(findings)}.`;
    case 'no-progress':
      return `The latest ${rounds === 1 ? 'round' : `${String(rounds)} rounds`} of "${step}" closed none of its open blocking findings, and nobody reported a fix of one: ${listed(findings)}.`;
    case 'returned-repeatedly':
      return `"${step}" sent the work back ${rounds === 1 ? 'once' : `${String(rounds)} times`}.${
        findings.length > 0
          ? ` ${findings.length === 1 ? '1 finding is' : `${String(findings.length)} findings are`} still unresolved despite reported fixes.`
          : ''
      }`;
  }
}
