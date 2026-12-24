import { FINDING_TEXT_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import { activeAttempt } from '@nevo/workflow';

import { WorkflowError } from '../errors';
import { findingDecisionsOf, foldFindings, type Finding } from '../findings/fold';
import {
  findingMarksOf,
  type FindingMark,
  type FindingMarkAnswer,
  type FindingProgress,
} from '../findings/model';
import type { AttemptRecord, OwnerActor, WorkflowRun, WorkflowSubject } from '../state/model';
import { samePerson } from '../state/same-person';
import { assertOwner } from './actors';
import { findingOf } from './decide-finding';
import { isoNow, loadSubject, ofSubject, type WorkflowDependencies } from './loaded-execution';
import { ExecutionWorkingSet } from './working-set';

export interface AnswerFindingInput {
  readonly subject: WorkflowSubject;
  /** The attempt the caller works on, refused once it ended; absent: the active one. */
  readonly attempt?: { readonly step: string; readonly attempt: number };
  readonly finding: string;
  /** `null` removes the person's own answer. */
  readonly answer: FindingMarkAnswer | null;
  /**
   * When the latest answer the caller saw in this attempt was saved, `null` for none. Another one is
   * refused, so an answer saved on another device is never overwritten unseen. Absent: not checked.
   */
  readonly expectedAt?: string | null;
  /** The person, from trusted Runtime/CLI context. */
  readonly actor: OwnerActor;
}

export interface AnswerFindingResult {
  readonly subject: WorkflowSubject;
  readonly finding: Finding;
  /** The answer was saved, or removed, already: nothing changed. */
  readonly replayed?: true;
}

/**
 * A person who works on a step answers an open finding of another step before they finish: they fixed
 * it, or they dispute it. The answer is saved in their open attempt (`FindingProgress`) and counts at
 * once, for every reader of the findings. It closes nothing and ends nothing, and it stays however the
 * attempt ends; from then on nobody changes it. Until then its author replaces or removes it.
 *
 * It is not committed by itself: like the start of the attempt it is part of the run record, which the
 * next owner's commit of the run takes.
 */
export async function answerFinding(
  dependencies: WorkflowDependencies,
  input: AnswerFindingInput,
): Promise<AnswerFindingResult> {
  assertOwner(input.actor, 'saves an answer to a finding before the step is finished');
  const answer = answerOf(input.answer);
  const operation = dependencies.operation ?? ((work) => work());

  return operation(() =>
    dependencies.serialize(async () => {
      const { subject } = input;
      const snapshot = await dependencies.store.read(subject.specId);
      const { run } = loadSubject(dependencies.catalogue, snapshot, subject);
      const decisions = findingDecisionsOf(snapshot, subject);
      const record = personsAttempt(run, input.attempt);
      const finding = findingOf(foldFindings(run, decisions), input.finding);
      assertAnswerable(finding, record);

      const marks = findingMarksOf(record);
      const said = marks.filter((mark) => mark.finding === finding.id);
      const own = said.find((mark) => samePerson(mark.actor, input.actor));
      if (answer === null ? said.length === 0 : own !== undefined && sameAnswer(own, answer)) {
        // An empty change finishes the publication a crash may have interrupted.
        await dependencies.store.apply(subject.specId, {});

        return { subject, finding, replayed: true as const };
      }

      if (input.expectedAt !== undefined && input.expectedAt !== (said.at(-1)?.at ?? null)) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CONFLICT',
          `The answer to ${finding.id} changed since you read it. Read the findings again, then save yours if it still holds.`,
        );
      }

      if (answer === null && own === undefined) {
        throw new WorkflowError(
          'WORKFLOW_EXECUTOR_NOT_ALLOWED',
          `Another person answered ${finding.id}; only they remove their answer. You can save your own.`,
        );
      }

      const kept = marks.filter((mark) => mark !== own);
      const next = withMarks(run, record, [
        ...kept,
        ...(answer !== null
          ? [{ ...answer, finding: finding.id, at: isoNow(dependencies), actor: input.actor }]
          : []),
      ]);
      const set = new ExecutionWorkingSet(snapshot, dependencies.catalogue);
      set.setRun(subject, next);
      await dependencies.store.apply(subject.specId, {
        ...set.change(),
        summary: `${answer === null ? 'remove the answer to' : 'answer'} finding ${finding.id}${ofSubject(subject)}`,
      });

      return { subject, finding: findingOf(foldFindings(next, decisions), finding.id) };
    }),
  );
}

function answerOf(answer: FindingMarkAnswer | null): FindingMarkAnswer | null {
  if (answer === null) {
    return null;
  }

  const text = answer.text?.trim() ?? '';
  if (text.length > FINDING_TEXT_MAX_LENGTH) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The text of an answer has at most ${String(FINDING_TEXT_MAX_LENGTH)} characters.`,
    );
  }

  if (answer.kind === 'addressed') {
    return { kind: 'addressed', ...(text !== '' ? { text } : {}) };
  }

  if (text === '') {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'Disputing a finding needs a reason.');
  }

  return { kind: 'disputed', text };
}

const sameAnswer = (mark: FindingMark, answer: FindingMarkAnswer): boolean =>
  mark.kind === answer.kind && mark.text === answer.text;

/** The active attempt when a person works on it; every other position says what to do first. */
function personsAttempt(run: WorkflowRun, requested: AnswerFindingInput['attempt']): AttemptRecord {
  const { position } = run;
  const active = activeAttempt(run);
  const ended = run.attempts.some(
    (record) =>
      record !== active && record.step === requested?.step && record.attempt === requested.attempt,
  );
  if (
    requested !== undefined &&
    (ended ||
      (active !== undefined &&
        (active.step !== requested.step || active.attempt !== requested.attempt)))
  ) {
    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      `The attempt ${requested.step}#${String(requested.attempt)} ${ended ? 'has ended; its answers to findings do not change any more' : 'is not the active one'}.`,
    );
  }

  switch (position.state) {
    case 'not-started':
      throw new WorkflowError(
        'WORKFLOW_POSITION_INVALID',
        'The workflow has not started. Start its first step, then answer its findings.',
      );
    case 'ready':
      throw new WorkflowError(
        'WORKFLOW_POSITION_INVALID',
        `Nobody works on the step "${position.step}" yet. Start it first; your answers are saved in the started step.`,
      );
    case 'awaiting-confirmation':
      throw new WorkflowError(
        'WORKFLOW_POSITION_INVALID',
        `The result of "${position.step}" waits for your confirmation. Confirm or reject it, then start the next step.`,
      );
    case 'terminal':
      throw new WorkflowError(
        'WORKFLOW_POSITION_INVALID',
        'The workflow has ended; its findings do not change any more.',
      );
  }

  if (active?.actor === undefined) {
    throw new WorkflowError(
      'WORKFLOW_POSITION_INVALID',
      `Nobody works on the step "${position.step}": it waits. Answer the finding in the step that follows.`,
    );
  }

  if (active.actor.class !== 'human') {
    throw new WorkflowError(
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      `An agent works on "${position.step}" and answers findings with its result. Take the step over to answer them yourself.`,
    );
  }

  return active;
}

function assertAnswerable(finding: Finding, record: AttemptRecord): void {
  if (finding.state !== 'open') {
    throw new WorkflowError(
      'WORKFLOW_FINDING_STATE_INVALID',
      `The finding ${finding.id} is ${finding.state} already; only an open finding is answered.`,
    );
  }

  if (finding.step === record.step) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The step "${finding.step}" raised ${finding.id}, so it does not answer it. Verify it, reject it or keep it open when you finish the step.`,
    );
  }
}

/** The run with the active attempt's saved answers replaced; none leaves the attempt as it started. */
function withMarks(
  run: WorkflowRun,
  record: AttemptRecord,
  marks: readonly FindingMark[],
): WorkflowRun {
  const { hostData: _saved, ...attempt } = record;
  const progress: FindingProgress = { kind: 'finding-progress', marks };

  return {
    ...run,
    attempts: run.attempts.map((candidate) =>
      candidate === record
        ? { ...attempt, ...(marks.length > 0 ? { hostData: progress } : {}) }
        : candidate,
    ),
  };
}
