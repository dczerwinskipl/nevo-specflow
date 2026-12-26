import { Type, type Static } from 'typebox';

/**
 * Shared vocabulary of the Specification documents layer. Owned by
 * `docs/reference/api/specification-documents.md` ("Shared vocabulary"); every literal below is
 * defined once and reused by the other schema files of this folder.
 */

/**
 * A union of string literals that keeps its literal type. `Static` of `Type.Union(values.map(Literal))`
 * collapses to `never`, so every closed vocabulary below is built through this helper.
 */
export function closedUnion<const T extends readonly string[]>(values: T) {
  return Type.Unsafe<T[number]>(Type.Union(values.map((value) => Type.Literal(value))));
}

/** Longest id on the wire, in characters. */
export const ID_MAX_LENGTH = 200;

/** Specification and document ids on the wire (existing id pattern). */
export const IdSchema = Type.String({
  minLength: 1,
  maxLength: ID_MAX_LENGTH,
  pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]*$',
});

/** `reason` and `blockedBy` of a commit state are open kebab-case strings: the documented vocabularies and later additions. */
export const KEBAB_CASE_PATTERN = '^[a-z][a-z0-9]*(-[a-z0-9]+)*$';

export const UuidSchema = Type.String({
  pattern:
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
});

/** Catalogue ids (archetype, document type): `^[a-z][a-z0-9-]{0,31}$`. */
export const CATALOGUE_ID_PATTERN = '^[a-z][a-z0-9-]{0,31}$';
export const CatalogueIdSchema = Type.String({ pattern: CATALOGUE_ID_PATTERN });

/** Registered document ids and template ids: `^[a-z0-9][a-z0-9-]{0,63}$`. */
export const DOCUMENT_ID_PATTERN = '^[a-z0-9][a-z0-9-]{0,63}$';
export const RegisteredDocumentIdSchema = Type.String({ pattern: DOCUMENT_ID_PATTERN });

export const CONTENT_KINDS = ['text', 'image', 'binary'] as const;
export const ContentKindSchema = closedUnion(CONTENT_KINDS);
export type ContentKind = (typeof CONTENT_KINDS)[number];

export const CLASSIFICATIONS = ['registered', 'unclassified'] as const;
export const ClassificationSchema = closedUnion(CLASSIFICATIONS);
export type Classification = (typeof CLASSIFICATIONS)[number];

/**
 * What a registered document's file holds, one model for Specification and Task documents:
 * `baseline` while it still has exactly the revision its registry entry records as
 * `baselineRevision` (the initial content the Engine itself wrote, from an archetype template or
 * generated, such as `task.md` from the Task's title and summary); `authored` once a person or an
 * agent changed it, when it was created from given content, or once its initial content was
 * accepted as it is (the entry no longer records a baseline; the text may be unchanged).
 */
export const DOCUMENT_CONTENT_STATES = ['baseline', 'authored'] as const;
export const DocumentContentStateSchema = closedUnion(DOCUMENT_CONTENT_STATES);
export type DocumentContentState = (typeof DOCUMENT_CONTENT_STATES)[number];

/** Longest `ref` of a document's origin, in characters. */
export const DOCUMENT_ORIGIN_REF_MAX_LENGTH = 200;

/**
 * Where a registered document's content came from, while its file still is exactly that content:
 * `ref` names the source (the version of a Session artifact, `artifact:<id>@<version>`) and
 * `sessionId` the Session that published it. A changed file has no origin any more. The Session and
 * the source may be gone: the document does not depend on them.
 */
export const DocumentOriginSchema = Type.Object(
  {
    ref: Type.String({ minLength: 1, maxLength: DOCUMENT_ORIGIN_REF_MAX_LENGTH }),
    sessionId: UuidSchema,
  },
  { additionalProperties: false },
);
export type DocumentOrigin = Static<typeof DocumentOriginSchema>;

/** Reasons an action is unavailable (kebab-case). Advisory in reads, authoritative in write errors. */
export const ACTION_REASONS = [
  'protected',
  'root',
  'archived',
  'branch-protected',
  'branch-not-allowed',
  'commit-blocked',
  'git-policy-invalid',
  'busy',
  'not-editable',
  'dangling',
  'attempt-commit',
  /** The caller may not manage the Specification (a read that knows the caller, for example an operation status). */
  'not-permitted',
  /**
   * `recover` of an interrupted write: not resolved per operation; the same save replays it, or the
   * operator takeover (`specs documents recover --confirmed-stopped`) does.
   */
  'operator-takeover',
] as const;
export const ActionReasonSchema = closedUnion(ACTION_REASONS);
export type ActionReason = (typeof ACTION_REASONS)[number];

export const ActionSchema = Type.Object(
  {
    available: Type.Boolean(),
    reason: Type.Optional(ActionReasonSchema),
    /** `busy` only: when a retry is worth trying, in milliseconds. Absent when waiting does not help. */
    retryAfterMs: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type Action = Static<typeof ActionSchema>;
