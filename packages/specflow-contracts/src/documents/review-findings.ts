import { Type, type Static } from 'typebox';

/**
 * The findings a step reports about the work it judges, and how a finish answers them (ADR 0040).
 * One finish carries one list of entries: a new finding, or one change of a finding the run has.
 */

export const FINDING_SEVERITIES = ['blocking', 'minor'] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

/** `open` until the step that raised it verifies or rejects it, or the owner rejects it or accepts its risk. */
export const FINDING_STATES = ['open', 'verified', 'rejected', 'risk-accepted'] as const;
export type FindingState = (typeof FINDING_STATES)[number];

/**
 * What a finish may say about a finding of the run, each with its text: the raising step verifies,
 * rejects or keeps it open; another step's attempt says how it answered it; only the owner accepts
 * its risk.
 */
export const FINDING_CHANGES = [
  'verified',
  'rejected',
  'still-open',
  'addressed',
  'disputed',
  'risk-accepted',
] as const;
export type FindingChangeKind = (typeof FINDING_CHANGES)[number];

/** `F1`, `F2`, ... in the order the run raised them; the Engine assigns it. */
export const FINDING_ID_PATTERN = '^F[1-9][0-9]{0,8}$';
export const FINDING_PLACE_MAX_LENGTH = 300;
/** The text of a finding and of every change of one. */
export const FINDING_TEXT_MAX_LENGTH = 4000;
/**
 * The size of the findings of one finish: their JSON, in UTF-8 bytes. It bounds what one request, the
 * attempt journal and one history entry hold, never how many findings a step may settle: thousands
 * with a short remark fit, and a run has no limit on its findings.
 */
export const FINDINGS_PER_FINISH_MAX_BYTES = 512 * 1024;

const FindingTextSchema = Type.String({ minLength: 1, maxLength: FINDING_TEXT_MAX_LENGTH });
export const FindingSeveritySchema = Type.Union([Type.Literal('blocking'), Type.Literal('minor')]);
export const FindingIdSchema = Type.String({ pattern: FINDING_ID_PATTERN });

/**
 * One entry of a finish: `place`, `severity` and `text` for a new finding, or the `id` of a finding
 * of the run with exactly one change. The Engine refuses any other combination and names the entry.
 */
export const FindingEntrySchema = Type.Object(
  {
    id: Type.Optional(FindingIdSchema),
    place: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: FINDING_PLACE_MAX_LENGTH,
        description: 'Where the problem is, in one line: architecture.md#section or src/a.ts:12.',
      }),
    ),
    severity: Type.Optional(FindingSeveritySchema),
    text: Type.Optional(FindingTextSchema),
    verified: Type.Optional(FindingTextSchema),
    rejected: Type.Optional(FindingTextSchema),
    'still-open': Type.Optional(FindingTextSchema),
    addressed: Type.Optional(FindingTextSchema),
    disputed: Type.Optional(FindingTextSchema),
    'risk-accepted': Type.Optional(FindingTextSchema),
  },
  { additionalProperties: false },
);
export type FindingEntry = Static<typeof FindingEntrySchema>;

export const FindingEntriesSchema = Type.Array(FindingEntrySchema, {
  description:
    'Findings of this finish: a new one (place, severity, text), or the id of an existing one with exactly one change and its reason. Any number of entries, 512 KiB of JSON together.',
});
