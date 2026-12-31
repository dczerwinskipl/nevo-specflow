import { Type, type Static } from 'typebox';

import { ClosingsUnreadableSchema, SpecOverviewItemSchema } from './common';

export const ArchivedSpecOverviewItemSchema = Type.Object(
  {
    ...SpecOverviewItemSchema.properties,
    completedAt: Type.Optional(
      Type.String({
        description:
          'Authoritative completion timestamp when known; never derive it from updatedAt.',
      }),
    ),
    archivedAt: Type.Optional(
      Type.String({
        description: 'Authoritative archive timestamp when known; never derive it from updatedAt.',
      }),
    ),
    unreadable: Type.Optional(
      Type.Object(
        {
          reason: Type.Union([
            Type.Literal('worktree-missing'),
            Type.Literal('worktree-mismatch'),
            Type.Literal('worktree-unreadable'),
            Type.Literal('manifest-missing'),
            Type.Literal('manifest-invalid'),
          ]),
        },
        {
          additionalProperties: false,
          description:
            'Why the checkout of the Specification could not be read, as in the current collection. Its archive is known from the last commit of its branch.',
        },
      ),
    ),
  },
  { additionalProperties: false },
);
export type ArchivedSpecOverviewItem = Static<typeof ArchivedSpecOverviewItemSchema>;

export const ArchiveSpecsOverviewSchema = Type.Object(
  {
    revision: Type.String(),
    collection: Type.Literal('archive'),
    items: Type.Array(ArchivedSpecOverviewItemSchema, {
      description:
        'Historical Specification records after per-item spec.view filtering. Archive has no Current classification, signals, sections or current executions.',
    }),
    closingsUnreadable: ClosingsUnreadableSchema,
  },
  { additionalProperties: false },
);
export type ArchiveSpecsOverview = Static<typeof ArchiveSpecsOverviewSchema>;
