import { Type, type Static } from 'typebox';
import { SpecIdSchema, TaskIdSchema } from '../identifiers';
import {
  AgentStepOriginSchema,
  DisplayTitleSchema,
  SessionIdSchema,
  SessionInfoSchema,
  TurnIdSchema,
  TurnStateSchema,
} from './model';

const closed = { additionalProperties: false } as const;
/** A provider or model title as the provider catalogue names it. */

export const SessionListLimits = { defaultLimit: 50, maxLimit: 100, scanBudget: 500 } as const;

export const SessionListArchivedSchema = Type.Union([
  Type.Literal('exclude'),
  Type.Literal('include'),
  Type.Literal('only'),
]);

/**
 * The order of a Session list: `created` (default) is the immutable creation order, newest first;
 * `activity` is the last meaningful activity (`lastActivityAt`), most recent first, ties by creation
 * order. Both page by keyset.
 */
export const SessionListOrderSchema = Type.Union([
  Type.Literal('created'),
  Type.Literal('activity'),
]);

/**
 * Selects Sessions; it never grants. `specId` and `standalone` are mutually exclusive and `taskId`
 * requires `specId`.
 */
export const SessionListFilterSchema = Type.Union([
  Type.Object({ archived: SessionListArchivedSchema }, closed),
  Type.Object(
    {
      specId: SpecIdSchema,
      taskId: Type.Optional(TaskIdSchema),
      archived: SessionListArchivedSchema,
    },
    closed,
  ),
  Type.Object({ standalone: Type.Literal(true), archived: SessionListArchivedSchema }, closed),
]);

/** Query of `GET /api/sessions`; the Runtime derives a {@link SessionListFilter} from it. */
export const SessionListQuerySchema = Type.Object(
  {
    specId: Type.Optional(SpecIdSchema),
    taskId: Type.Optional(TaskIdSchema),
    standalone: Type.Optional(Type.Literal(true)),
    archived: Type.Optional(SessionListArchivedSchema),
    order: Type.Optional(SessionListOrderSchema),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: SessionListLimits.maxLimit })),
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
  },
  closed,
);

/** A row's association, redacted unless the caller has `spec.view` at its `specId`. */
export const ListAssociationSchema = Type.Union([
  Type.Object({ kind: Type.Literal('standalone') }, closed),
  Type.Object(
    {
      kind: Type.Literal('specification'),
      specId: SpecIdSchema,
      taskIds: Type.Array(TaskIdSchema, { uniqueItems: true }),
    },
    closed,
  ),
  /** Associated, but the caller lacks `spec.view`: no identifiers. */
  Type.Object({ kind: Type.Literal('restricted') }, closed),
]);

export const SessionListItemSchema = Type.Object(
  {
    // A managed Session UUID or a demo catalogue Session id.
    sessionId: SessionIdSchema,
    title: Type.Optional(SessionInfoSchema.properties.title),
    providerId: SessionInfoSchema.properties.providerId,
    /** The provider's display title from the Runtime's catalogue; absent when it is not listed. */
    providerTitle: Type.Optional(DisplayTitleSchema),
    modelId: Type.Optional(SessionInfoSchema.properties.modelId),
    /** The model's display title from the provider catalogue; absent when it is not listed. */
    modelTitle: Type.Optional(DisplayTitleSchema),
    /** The model's effort the Session runs with ("high"); absent for the provider's default. */
    effort: Type.Optional(SessionInfoSchema.properties.effort),
    /** The title of the provider mode the Session runs in (Auto, Manual, ...); absent when not
     * listed. */
    providerModeTitle: Type.Optional(DisplayTitleSchema),
    /** Effective readiness: the same provider projection as the single-Session read. */
    readiness: SessionInfoSchema.properties.readiness,
    activeTurn: Type.Optional(
      Type.Object({ turnId: TurnIdSchema, state: TurnStateSchema }, closed),
    ),
    archivedAt: Type.Optional(SessionInfoSchema.properties.archivedAt),
    createdAt: SessionInfoSchema.properties.createdAt,
    updatedAt: SessionInfoSchema.properties.updatedAt,
    /**
     * The last meaningful activity: moved by a Turn, a conversation entry, an interaction or a tool
     * work item, never by rename, archive, unarchive or telemetry, and it never decreases. The
     * `activity` list order reads it.
     */
    lastActivityAt: SessionInfoSchema.properties.updatedAt,
    association: ListAssociationSchema,
    /** An agent step execution Session's step and attempt (only with a `specification` association). */
    agentStep: Type.Optional(AgentStepOriginSchema),
  },
  closed,
);

/** A page may hold fewer than `limit` items, even none, while `nextCursor` is present. */
export const SessionListPageSchema = Type.Object(
  {
    items: Type.Array(SessionListItemSchema, { maxItems: SessionListLimits.maxLimit }),
    nextCursor: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
  },
  closed,
);

export type SessionListArchived = Static<typeof SessionListArchivedSchema>;
export type SessionListOrder = Static<typeof SessionListOrderSchema>;
export type SessionListFilter = Static<typeof SessionListFilterSchema>;
export type SessionListQuery = Static<typeof SessionListQuerySchema>;
export type ListAssociation = Static<typeof ListAssociationSchema>;
export type SessionListItem = Static<typeof SessionListItemSchema>;
export type SessionListPage = Static<typeof SessionListPageSchema>;
