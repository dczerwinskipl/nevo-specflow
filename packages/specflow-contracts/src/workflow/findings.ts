import { Type, type Static } from 'typebox';

import {
  FINDING_CHANGES,
  FindingIdSchema,
  FindingSeveritySchema,
  FINDING_STATES,
} from '../documents/review-findings';
import { WorkflowActorSchema } from './actor';

/**
 * The findings of a workflow run as the action projection shows them (ADR 0040): computed by the
 * Engine from the run's results and the owner's decisions. A run has no limit on its findings, so
 * the lists have none either.
 */

const StepId = Type.String({ minLength: 1, maxLength: 200 });
const literals = <const T extends readonly string[]>(values: T) =>
  Type.Unsafe<T[number]>(Type.Union(values.map((value) => Type.Literal(value))));

/** The attempt that said something about a finding; `sequence` is its place in the run's history. */
const byAttempt = {
  step: StepId,
  attempt: Type.Integer({ minimum: 1 }),
  sequence: Type.Integer({ minimum: 1 }),
};

/** Who answered, and when: a saved answer when it was saved, one of a finish when the attempt ended. */
const answered = { ...byAttempt, actor: WorkflowActorSchema, at: Type.String() };

/**
 * What an attempt of another step answered. A person's answer is saved in their attempt before they
 * finish it; only such an `addressed` may have no text.
 */
export const FindingAnswerSchema = Type.Union([
  Type.Object({ ...answered, kind: Type.Literal('addressed'), text: Type.Optional(Type.String()) }),
  Type.Object({ ...answered, kind: Type.Literal('disputed'), text: Type.String() }),
]);
export type FindingAnswer = Static<typeof FindingAnswerSchema>;

export const FindingSchema = Type.Object({
  id: FindingIdSchema,
  place: Type.String(),
  severity: FindingSeveritySchema,
  text: Type.String(),
  /** The attempt that raised it. Its step is the one that verifies or rejects it. */
  ...byAttempt,
  state: literals(FINDING_STATES),
  /** What attempts of other steps answered, oldest first; the last one is current. None: no answer. */
  answers: Type.Array(FindingAnswerSchema),
  /** Why later attempts of the raising step kept it open, oldest first. */
  remarks: Type.Array(Type.Object({ ...byAttempt, text: Type.String() })),
  /** For a closed finding: why, when, and by which attempt or by the owner outside a finish. */
  closed: Type.Optional(
    Type.Object({
      reason: Type.String(),
      at: Type.String(),
      by: Type.Union([
        Type.Object({ kind: Type.Literal('attempt'), ...byAttempt }),
        /** `after`: the last settled record of the run; `during`: the attempt after it was in progress or waited. */
        Type.Object({
          kind: Type.Literal('owner'),
          after: Type.Integer({ minimum: 0 }),
          during: Type.Optional(Type.Literal(true)),
        }),
      ]),
    }),
  ),
});
export type Finding = Static<typeof FindingSchema>;

/** One recorded entry of a result: a finding it raises, or a change of one. */
export const FindingChangeSchema = Type.Union([
  Type.Object({
    id: FindingIdSchema,
    change: Type.Literal('raised'),
    place: Type.String(),
    severity: FindingSeveritySchema,
    text: Type.String(),
  }),
  Type.Object({ id: FindingIdSchema, change: literals(FINDING_CHANGES), text: Type.String() }),
]);
export type FindingChange = Static<typeof FindingChangeSchema>;

export const FINDING_SIGNAL_KINDS = [
  'still-open-after-fixes',
  'same-place',
  'no-progress',
  'returned-repeatedly',
] as const;
/**
 * A pattern that repeats in the findings of a run, computed by the Engine: a finding still open
 * after several reported fixes, blocking findings at one place in several rounds, or rounds that
 * closed no blocking finding while nobody reported a fix of one; or, whatever the findings, a step that
 * sent the work back as often as the workflow allows. For the owner's information; it holds nothing back.
 */
export const FindingSignalSchema = Type.Object({
  kind: literals(FINDING_SIGNAL_KINDS),
  /** The step whose findings repeat, or the one that sent the work back too often. */
  step: StepId,
  /** `returned-repeatedly`: the open ones a fix was reported for before the last return; may be empty. */
  findings: Type.Array(FindingIdSchema),
  /** `returned-repeatedly`: how many times that step sent the work back. */
  rounds: Type.Integer({ minimum: 1 }),
  /** `same-place`: the place, without its line. */
  place: Type.Optional(Type.String()),
});
export type FindingSignal = Static<typeof FindingSignalSchema>;

export const RunFindingsSchema = Type.Object({
  /** The open findings, blocking ones first, each group in the order it was raised. */
  open: Type.Array(FindingSchema),
  /** How many findings are closed, by state. */
  closed: Type.Object({
    verified: Type.Integer({ minimum: 0 }),
    rejected: Type.Integer({ minimum: 0 }),
    'risk-accepted': Type.Integer({ minimum: 0 }),
  }),
  /**
   * What a result that waits for the owner's confirmation says about findings. It is in neither
   * list until the owner confirms the result, and is dropped when they reject it.
   */
  pending: Type.Optional(Type.Array(FindingChangeSchema)),
  signals: Type.Optional(Type.Array(FindingSignalSchema)),
});
export type RunFindings = Static<typeof RunFindingsSchema>;
