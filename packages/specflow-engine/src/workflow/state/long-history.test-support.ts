import type { AttemptRecord, WorkflowRun } from './model';

/**
 * A run whose history is `count` attempts long, made from its last two (a finished attempt and the
 * one that sent the work back to the same step): the pair is repeated with the attempt numbers and
 * sequences the coordinator would have given, so the position stays the one the run has. `feedback`
 * replaces the text of the repeated results.
 */
export function withLongHistory(run: WorkflowRun, count: number, feedback: string): WorkflowRun {
  const [first, second] = run.attempts.slice(-2) as [AttemptRecord, AttemptRecord];
  const attempts = [...run.attempts];
  let sequence = Math.max(...[...run.attempts, ...run.returns].map((record) => record.sequence));
  for (let round = 1; attempts.length < count; round += 1) {
    for (const record of [first, second]) {
      sequence += 1;
      attempts.push({
        ...structuredClone(record),
        attempt: record.attempt + round,
        sequence,
        ...(record.outcome?.kind === 'transition'
          ? { outcome: { ...structuredClone(record.outcome), feedback } }
          : {}),
      });
    }
  }

  return { ...run, attempts };
}
