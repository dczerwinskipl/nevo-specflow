import { FILE_HEADERS_ONLY, createTwoFilesPatch } from 'diff';
import { isApiError } from '../../../../api';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';

/** The Task's document the agent asks to change. */
export const TASK_DOCUMENT = 'task.md';

/** Lines added and removed beyond which the difference is not searched for (about 60 ms at most). */
const MAX_EDIT_LENGTH = 1000;

/** The whole of `text` as the lines of one side of a hunk. */
function wholeSide(text: string, sign: '-' | '+') {
  const lines = text.split('\n');
  const ended = lines.at(-1) === '';
  if (ended) {
    lines.pop();
  }

  return {
    count: lines.length,
    lines: [
      ...lines.map((line) => sign + line),
      ...(ended || lines.length === 0 ? [] : ['\\ No newline at end of file']),
    ],
  };
}

/** The whole text replaced, for texts too different to compare while the card is drawn. */
function wholeTextPatch(before: string, after: string): string {
  const [from, to] = [wholeSide(before, '-'), wholeSide(after, '+')];
  const start = (count: number) => String(Math.min(count, 1));

  return [
    `--- a/${TASK_DOCUMENT}`,
    `+++ b/${TASK_DOCUMENT}`,
    `@@ -${start(from.count)},${String(from.count)} +${start(to.count)},${String(to.count)} @@`,
    ...from.lines,
    ...to.lines,
    '',
  ].join('\n');
}

/** The change as a Git patch, as the diff component reads it. */
export function taskChangePatch(before: string, after: string): string {
  const compared = createTwoFilesPatch(
    `a/${TASK_DOCUMENT}`,
    `b/${TASK_DOCUMENT}`,
    before,
    after,
    undefined,
    undefined,
    { context: 1, headerOptions: FILE_HEADERS_ONLY, maxEditLength: MAX_EDIT_LENGTH },
  );
  const patch = compared ?? wholeTextPatch(before, after);

  return `diff --git a/${TASK_DOCUMENT} b/${TASK_DOCUMENT}\n${patch}`;
}

/** Why the answer was not saved, in one sentence. */
export function taskChangeFailureKey(error: unknown) {
  const refusal = workflowRefusalOf(error);
  if (refusal.outcomeUnknown) {
    return 'workflowExecution.taskChange.failed.unknown' as const;
  }

  if (
    refusal.code === 'WORKFLOW_ACTOR_NOT_ALLOWED' ||
    (isApiError(error) && error.kind === 'forbidden')
  ) {
    return 'workflowExecution.taskChange.failed.forbidden' as const;
  }

  const key = workflowRefusalKey(refusal);

  return key === 'workflowExecution.refusal.busy' ||
    key === 'workflowExecution.refusal.lockRecovery'
    ? key
    : ('workflowExecution.taskChange.failed.other' as const);
}
