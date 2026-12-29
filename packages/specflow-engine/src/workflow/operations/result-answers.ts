import { agentAttemptBindingOf, type AttemptRecord, type WorkflowRun } from '../state/model';
import type { ResultAnswer } from '../state/result-answer';
import type { ExecutionSnapshot } from '../state/store';
import type { ExecutionHolds } from './loaded-execution';

/** The owner's answers that are not applied (ADR 0049), by the attempt id of the result. */
export type ResultAnswers = ReadonlyMap<string, ResultAnswer>;

export const NO_RESULT_ANSWERS: ResultAnswers = new Map();

/** The attempt whose result waits for the owner, if the run stands there. */
export function awaitedAttemptOf(run: WorkflowRun): AttemptRecord | undefined {
  const { position } = run;

  return position.state === 'awaiting-confirmation'
    ? run.attempts.find(
        (record) => record.step === position.step && record.attempt === position.attempt,
      )
    : undefined;
}

export const answerOf = (
  answers: ResultAnswers,
  record: AttemptRecord | undefined,
): ResultAnswer | undefined => answers.get(agentAttemptBindingOf(record)?.attemptId ?? '');

/** The answers to the results of the Specification and of its Tasks that wait for the owner now. */
export async function readResultAnswers(
  holds: Pick<ExecutionHolds, 'resultAnswer'> | undefined,
  snapshot: ExecutionSnapshot,
): Promise<ResultAnswers> {
  if (!holds?.resultAnswer) {
    return NO_RESULT_ANSWERS;
  }

  const runs = [
    snapshot.specification?.value.run,
    ...snapshot.runs.map((record) => record.value.run),
  ];
  const answers = new Map<string, ResultAnswer>();
  for (const run of runs) {
    const attemptId = run && agentAttemptBindingOf(awaitedAttemptOf(run))?.attemptId;
    const answer = attemptId === undefined ? undefined : await holds.resultAnswer(attemptId);
    if (attemptId !== undefined && answer !== undefined) {
      answers.set(attemptId, answer);
    }
  }

  return answers;
}
