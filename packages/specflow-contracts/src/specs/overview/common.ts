import { Type, type Static } from 'typebox';

import { SpecificationClosingSchema } from '../closing';

export const SpecsCollectionSchema = Type.Union(
  [Type.Literal('current'), Type.Literal('archive')],
  {
    description:
      'Select Current (default) or Archive; unknown and additional query parameters are rejected.',
  },
);
export type SpecsCollection = Static<typeof SpecsCollectionSchema>;

/** Of a list: no item has its `closing`, although there may be some. */
export const ClosingsUnreadableSchema = Type.Optional(
  Type.Literal(true, {
    description:
      'The closings through a pull request could not be read, so no item says that it is being closed. Absent: they were read.',
  }),
);

export const SpecOverviewItemSchema = Type.Object({
  id: Type.String(),
  title: Type.String(),
  key: Type.Optional(Type.String()),
  pullRequests: Type.Optional(
    Type.Array(Type.Object({ number: Type.Integer(), url: Type.String() }), {
      description:
        'Of an archived Specification: the pull request that brought its archive, only for a person with repository.view. Absent when it was closed without one or in another clone. A current one never has it: its pull requests are in GET /api/change-requests.',
    }),
  ),
  tags: Type.Optional(Type.Array(Type.String())),
  updatedAt: Type.Optional(
    Type.String({
      description: 'Absent when the checkout of the Specification could not be read.',
    }),
  ),
  // Null means progress was not projected, not zero completed tasks.
  progress: Type.Union(
    [
      Type.Object({
        completed: Type.Integer({ minimum: 0 }),
        total: Type.Integer({ minimum: 0 }),
      }),
      Type.Null(),
    ],
    {
      description:
        'Task progress: null means unavailable/unknown, not zero completed Tasks. A real empty Task set is completed=0 and total=0.',
    },
  ),
  /**
   * It is being closed through a pull request. With `closedAt` it is closed, and in the archive
   * collection although its files are still found in the worktree.
   */
  closing: Type.Optional(SpecificationClosingSchema),
});
export type SpecOverviewItem = Static<typeof SpecOverviewItemSchema>;

export const SpecsOverviewQuerySchema = Type.Object(
  { collection: Type.Optional(SpecsCollectionSchema) },
  { additionalProperties: false },
);
