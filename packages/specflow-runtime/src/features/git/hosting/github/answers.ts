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
      status: Type.String(),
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

const RollupSchema = Maybe(Type.Object({ state: Type.String() }));
const Flag = Maybe(Type.Boolean());
const MaybeCount = Maybe(Type.Integer());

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
  mergeCommit: Maybe(Type.Object({ oid: Type.String() })),
  /** Both are `UNKNOWN` until GitHub has worked them out, which a first read starts. */
  mergeable: MaybeText,
  mergeStateStatus: MaybeText,
  /** `null` when no review is required. */
  reviewDecision: MaybeText,
  isMergeQueueEnabled: Flag,
  mergeQueueEntry: Maybe(Type.Object({ position: MaybeCount })),
  autoMergeRequest: Maybe(Type.Object({})),
  stack: Maybe(Type.Object({})),
  latestOpinionatedReviews: Maybe(Nodes(Type.Object({ state: Type.String() }))),
  reviewThreads: Maybe(Nodes(Type.Object({ isResolved: Type.Boolean() }))),
  earlier: Maybe(Nodes(Type.Object({ commit: Type.Object({ statusCheckRollup: RollupSchema }) }))),
  /** `null` when the branch was deleted. */
  baseRef: Maybe(
    Type.Object({
      compare: Maybe(Type.Object({ behindBy: Type.Integer() })),
      target: Maybe(Type.Object({ statusCheckRollup: RollupSchema })),
      rules: Maybe(
        Nodes(
          Type.Object({
            type: MaybeText,
            parameters: Maybe(
              Type.Object({
                strictRequiredStatusChecksPolicy: Flag,
                allowedMergeMethods: Maybe(Contexts),
                requiredApprovingReviewCount: MaybeCount,
                requiredReviewThreadResolution: Flag,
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
          requiresStrictStatusChecks: Flag,
          requiredApprovingReviewCount: MaybeCount,
          requiresConversationResolution: Flag,
          requiresLinearHistory: Flag,
        }),
      ),
      refUpdateRule: Maybe(
        Type.Object({
          requiredStatusCheckContexts: Maybe(Contexts),
          requiredApprovingReviewCount: MaybeCount,
          requiresConversationResolution: Flag,
          requiresLinearHistory: Flag,
        }),
      ),
    }),
  ),
  commits: Type.Object({
    totalCount: Type.Optional(Type.Integer()),
    ...Nodes(
      Type.Object({
        commit: Type.Object({
          oid: Type.Optional(Type.String()),
          /** `null` without any check, and also when the token may not read them (then an error says so). */
          statusCheckRollup: Maybe(Type.Object({ contexts: Maybe(PageSchema) })),
        }),
      }),
    ).properties,
  }),
});
export type PullRequest = Static<typeof PullRequestSchema>;

/** The repository and the login, the same for every pull request of an answer. */
const about = {
  viewer: Maybe(Type.Object({ login: Type.String() })),
  about: Maybe(
    Type.Object({
      isFork: Flag,
      /** GraphQL follows a renamed repository, so it can be another one than was asked for. */
      nameWithOwner: MaybeText,
      viewerPermission: MaybeText,
      viewerDefaultMergeMethod: MaybeText,
      squashMergeAllowed: Flag,
      mergeCommitAllowed: Flag,
      rebaseMergeAllowed: Flag,
      /** `null` when the default branch has no such folder. */
      workflows: Maybe(Type.Object({})),
    }),
  ),
};
export type About = Static<Type.TObject<typeof about>>;

export const ListAnswerSchema = Type.Object({
  ...about,
  /** `null` for a branch the repository does not have. */
  heads: Maybe(
    Type.Record(
      Type.String(),
      Maybe(Type.Object({ target: Maybe(Type.Object({ oid: Type.String() })) })),
    ),
  ),
  repository: Type.Union([
    Type.Null(),
    Type.Record(
      Type.String(),
      Type.Object({ nodes: Type.Array(Type.Union([PullRequestSchema, Type.Null()])) }),
    ),
  ]),
});

export const DetailsAnswerSchema = Type.Object({
  ...about,
  repository: Type.Union([
    Type.Null(),
    Type.Object({ pullRequest: Type.Union([PullRequestSchema, Type.Null()]) }),
  ]),
});

const OpenPullRequestSchema = Type.Object({
  ...PullRequestSchema.properties,
  /** `null` when the account was deleted. */
  author: Maybe(Type.Object({ login: Type.String() })),
});
export type OpenPullRequest = Static<typeof OpenPullRequestSchema>;

const BranchCommitSchema = Type.Object({
  oid: Type.String(),
  statusCheckRollup: Maybe(Type.Object({ contexts: Maybe(PageSchema) })),
  /** With the commit itself. */
  history: Maybe(Nodes(Type.Object({ statusCheckRollup: RollupSchema }))),
});
/** `null` for a branch the repository does not have. */
const BranchSchema = Maybe(Type.Object({ target: Maybe(BranchCommitSchema) }));

/** A page of the open pull requests; with the first one also what is known of the repository. */
export const ProjectAnswerSchema = Type.Object({
  repository: Type.Union([
    Type.Null(),
    Type.Object({
      isFork: Flag,
      workflows: Maybe(Type.Object({})),
      integration: BranchSchema,
      pullRequests: Type.Object({
        pageInfo: Type.Object({ hasNextPage: Type.Boolean(), endCursor: MaybeText }),
        nodes: Type.Array(Type.Union([OpenPullRequestSchema, Type.Null()])),
      }),
    }),
  ]),
});
export type ProjectAnswer = Static<typeof ProjectAnswerSchema>;

export const BranchChecksAnswerSchema = Type.Object({
  repository: Type.Union([Type.Null(), Type.Object({ integration: BranchSchema })]),
});

const MergedPullRequestSchema = Type.Pick(PullRequestSchema, [
  'number',
  'title',
  'isCrossRepository',
  'headRefName',
  'headRefOid',
  'baseRefName',
  'mergeCommit',
]);
export type MergedPullRequest = Static<typeof MergedPullRequestSchema>;

/** The merged pull requests of each branch that was asked about; `null` for one GitHub left out. */
export const MergedAnswerSchema = Type.Object({
  repository: Type.Union([
    Type.Null(),
    Type.Record(
      Type.String(),
      Type.Object({
        pageInfo: Type.Object({ hasNextPage: Type.Boolean() }),
        nodes: Type.Array(Type.Union([MergedPullRequestSchema, Type.Null()])),
      }),
    ),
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

/** Commits of a pull request with everybody who wrote them, the oldest first. */
const SquashCommitsSchema = Type.Object({
  totalCount: Type.Integer(),
  pageInfo: Type.Object({ hasPreviousPage: Type.Boolean(), startCursor: MaybeText }),
  ...Nodes(
    Type.Object({
      commit: Type.Object({
        oid: Type.String(),
        parents: Nodes(Type.Object({ oid: Type.String() })),
        /** The author, then the ones of `Co-authored-by`. */
        authors: Nodes(
          Type.Object({
            name: MaybeText,
            email: MaybeText,
            user: Maybe(Type.Object({ login: Type.String() })),
          }),
        ),
      }),
    }),
  ).properties,
});
export type SquashCommits = Static<typeof SquashCommitsSchema>;

/** What the text of a squash commit is made of. */
export const SquashAnswerSchema = Type.Object({
  repository: Maybe(
    Type.Object({
      pullRequest: Maybe(
        Type.Object({
          title: Type.String(),
          body: MaybeText,
          author: Maybe(Type.Object({ login: Type.String() })),
          isCrossRepository: Type.Boolean(),
          headRefName: Type.String(),
          headRefOid: Type.String(),
          baseRefName: Type.String(),
          commits: SquashCommitsSchema,
        }),
      ),
      /** The merged ones of the same branch, newest first. */
      merged: Maybe(
        Nodes(
          Type.Object({
            headRefOid: Type.String(),
            baseRefName: Type.String(),
            isCrossRepository: Type.Boolean(),
          }),
        ),
      ),
    }),
  ),
});

export const TemplateAnswerSchema = Type.Object({
  repository: Maybe(
    Type.Object({
      pullRequestTemplates: Maybe(
        Type.Array(Type.Object({ filename: MaybeText, body: MaybeText })),
      ),
    }),
  ),
});

export const DraftAnswerSchema = Type.Object({
  repository: Maybe(
    Type.Object({
      pullRequest: Maybe(
        Type.Object({
          id: Type.String(),
          state: Type.String(),
          isDraft: Type.Boolean(),
          isCrossRepository: Type.Boolean(),
          headRefName: Type.String(),
        }),
      ),
    }),
  ),
});

export const ReadyAnswerSchema = Type.Object({
  markPullRequestReadyForReview: Type.Object({
    pullRequest: Type.Object({ isDraft: Type.Boolean() }),
  }),
});

export const StateAnswerSchema = Type.Object({
  repository: Maybe(
    Type.Object({
      pullRequest: Maybe(Type.Object({ state: Type.String(), headRefOid: Type.String() })),
    }),
  ),
});

/** A pull request that was just closed, over REST. `merged` when somebody had merged it before. */
export const ClosedSchema = Type.Object({
  state: Type.Literal('closed'),
  merged: Type.Boolean(),
});

/** A new pull request, over REST. */
export const CreatedSchema = Type.Object({
  number: Type.Integer({ minimum: 1 }),
  title: Type.String(),
});

/** Why GitHub refused a request over REST with 422. */
export const RefusalSchema = Type.Object({
  errors: Type.Array(Type.Object({ code: MaybeText, field: MaybeText, message: MaybeText })),
});

/**
 * A [merge in the background](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request-asynchronously):
 * the answer to the request and its result. The details of a pending one are there with `pending`.
 */
export const MergeAnswerSchema = Type.Object({
  status: Type.String(),
  details: Maybe(
    Type.Object({
      uuid: MaybeText,
      merge_method: MaybeText,
      merge_action: MaybeText,
      expected_head_sha: MaybeText,
    }),
  ),
});
