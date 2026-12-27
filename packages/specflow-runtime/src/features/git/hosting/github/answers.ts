import { Type, type Static, type TSchema } from 'typebox';

/** The parts of GitHub's answers SpecFlow reads. An answer of any other shape is refused whole. */

const Maybe = <T extends TSchema>(schema: T) => Type.Optional(Type.Union([schema, Type.Null()]));
const MaybeText = Maybe(Type.String());
const Contexts = Type.Array(Type.String());
/** A list in which GitHub puts `null` for an entry the token may not read. */
const Nodes = <T extends TSchema>(schema: T) =>
  Type.Object({ nodes: Maybe(Type.Array(Type.Union([schema, Type.Null()]))) });

export const CheckRunSchema = Type.Object({
  __typename: Type.Literal('CheckRun'),
  databaseId: Maybe(Type.Integer()),
  name: Type.String(),
  status: Type.String(),
  conclusion: MaybeText,
  startedAt: MaybeText,
  completedAt: MaybeText,
  detailsUrl: MaybeText,
  isRequired: Type.Optional(Type.Boolean()),
  checkSuite: Maybe(
    Type.Object({
      app: Maybe(Type.Object({ databaseId: Maybe(Type.Integer()), name: MaybeText })),
      workflowRun: Maybe(
        Type.Object({
          /** What started it: `push`, `pull_request`. */
          event: Type.String(),
          file: Maybe(Type.Object({ path: Type.String() })),
          workflow: Maybe(Type.Object({ name: Type.String() })),
        }),
      ),
    }),
  ),
  annotations: Maybe(
    Nodes(
      Type.Object({
        annotationLevel: MaybeText,
        path: Type.String(),
        title: MaybeText,
        message: Type.String(),
        location: Maybe(Type.Object({ start: Type.Object({ line: Type.Integer() }) })),
      }),
    ),
  ),
});
export type CheckRun = Static<typeof CheckRunSchema>;

export const StatusContextSchema = Type.Object({
  __typename: Type.Literal('StatusContext'),
  context: Type.String(),
  state: Type.String(),
  targetUrl: MaybeText,
  isRequired: Type.Optional(Type.Boolean()),
});
export type StatusContext = Static<typeof StatusContextSchema>;

const PageSchema = Type.Object({
  pageInfo: Type.Object({ hasNextPage: Type.Boolean(), endCursor: MaybeText }),
  nodes: Type.Array(Type.Union([CheckRunSchema, StatusContextSchema, Type.Null()])),
});
export type ChecksPage = Static<typeof PageSchema>;

export const PullRequestSchema = Type.Object({
  number: Type.Integer({ minimum: 1 }),
  title: Type.String(),
  state: Type.Union([Type.Literal('OPEN'), Type.Literal('CLOSED'), Type.Literal('MERGED')]),
  isDraft: Type.Boolean(),
  isCrossRepository: Type.Boolean(),
  headRefName: Type.String(),
  headRefOid: Type.String(),
  baseRefName: Type.String(),
  baseRefOid: Type.String(),
  createdAt: Type.String(),
  closedAt: MaybeText,
  /** `null` when the branch was deleted. */
  baseRef: Maybe(
    Type.Object({
      rules: Maybe(
        Nodes(
          Type.Object({
            parameters: Maybe(
              Type.Object({
                requiredStatusChecks: Type.Optional(
                  Type.Array(Type.Object({ context: Type.String() })),
                ),
              }),
            ),
          }),
        ),
      ),
      branchProtectionRule: Maybe(
        Type.Object({
          requiresStatusChecks: Type.Boolean(),
          requiredStatusCheckContexts: Maybe(Contexts),
        }),
      ),
      refUpdateRule: Maybe(Type.Object({ requiredStatusCheckContexts: Maybe(Contexts) })),
    }),
  ),
  commits: Nodes(
    Type.Object({
      commit: Type.Object({
        oid: Type.Optional(Type.String()),
        /** `null` without any check, and also when the token may not read them (then an error says so). */
        statusCheckRollup: Maybe(Type.Object({ contexts: Maybe(PageSchema) })),
      }),
    }),
  ),
});
export type PullRequest = Static<typeof PullRequestSchema>;

export const ListAnswerSchema = Type.Object({
  repository: Type.Union([
    Type.Null(),
    Type.Record(
      Type.String(),
      Type.Object({ nodes: Type.Array(Type.Union([PullRequestSchema, Type.Null()])) }),
    ),
  ]),
});

export const DetailsAnswerSchema = Type.Object({
  repository: Type.Union([
    Type.Null(),
    Type.Object({ pullRequest: Type.Union([PullRequestSchema, Type.Null()]) }),
  ]),
});

export const ErrorsSchema = Type.Array(
  Type.Object({
    type: MaybeText,
    message: MaybeText,
    path: Maybe(Type.Array(Type.Union([Type.String(), Type.Number()]))),
  }),
);
export type AnswerErrors = Static<typeof ErrorsSchema>;
