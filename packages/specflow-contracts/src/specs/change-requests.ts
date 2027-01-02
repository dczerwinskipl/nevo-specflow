import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';
import { SpecIdSchema } from '../identifiers';
import { CloseUuidSchema } from './close';

/**
 * The pull requests of a Specification's branch with their checks, read from the project's Git host
 * (ADR 0046). "Change request" is the neutral word of the code and the API: the interface says pull
 * request or merge request, by the provider's `term`.
 *
 * Titles, names and messages were written outside SpecFlow. They are plain text of a bounded length,
 * and every link is `https`.
 */

const closed = { additionalProperties: false } as const;
const Count = Type.Integer({ minimum: 0 });
const CommitId = Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' });

/** The Git hosts SpecFlow recognises; `gitlab` is recognised and not supported yet. */
export const GIT_HOSTING_PROVIDERS = ['github', 'gitlab'] as const;
export type GitHostingProviderId = (typeof GIT_HOSTING_PROVIDERS)[number];

export const HostingProviderSchema = Type.Object(
  {
    id: closedUnion(GIT_HOSTING_PROVIDERS),
    /** `GitHub`. */
    name: Type.String(),
    /** What the provider calls a change request. */
    term: closedUnion(['pull-request', 'merge-request'] as const),
  },
  closed,
);
export type HostingProvider = Static<typeof HostingProviderSchema>;

/**
 * Why there is nothing to read, without any request sent. The screens of a Specification then look
 * as they do without a Git host; Settings says why.
 */
export const HOSTING_UNAVAILABLE_REASONS = [
  'git-off',
  'no-remote',
  /** `git.hosting.provider: none`. */
  'switched-off',
  'unknown-host',
  /** A recognised provider SpecFlow cannot read yet; `provider` names it. */
  'unsupported',
] as const;
export type HostingUnavailableReason = (typeof HOSTING_UNAVAILABLE_REASONS)[number];

export const HostingUnavailableSchema = Type.Object(
  {
    status: Type.Literal('unavailable'),
    reason: closedUnion(HOSTING_UNAVAILABLE_REASONS),
    provider: Type.Optional(HostingProviderSchema),
  },
  closed,
);

/**
 * How the user signs in: `command` for the provider's own program, or `variable`, the name of the
 * configured environment variable that is not set or holds no valid token.
 */
export const HostingSignInHintSchema = Type.Object(
  { command: Type.Optional(Type.String()), variable: Type.Optional(Type.String()) },
  closed,
);

/** Why the last read failed. The answer then holds what was read before, as of `readAt`. */
export const HostingFailureSchema = Type.Object(
  {
    kind: closedUnion([
      'no-credentials',
      /** The host refused the token. */
      'auth',
      /** The token may not read this repository. */
      'forbidden',
      'not-found',
      /**
       * Of creating, its form and merging: the repository was renamed or moved. Other reads follow it,
       * writes do not, and the host did nothing. The URL of the project's remote needs the new address.
       */
      'moved',
      /** Nothing is sent before `retryAt`. */
      'rate-limited',
      'unreachable',
      'timeout',
      'other',
    ] as const),
    retryAt: Type.Optional(Type.String()),
    /** With `no-credentials` and `auth`. */
    signIn: Type.Optional(HostingSignInHintSchema),
  },
  closed,
);
export type HostingFailure = Static<typeof HostingFailureSchema>;

/**
 * The result of the checks that count: the required ones when the repository has any (`required`),
 * otherwise every check.
 */
export const CiSummarySchema = Type.Object(
  {
    result: closedUnion([
      /**
       * The repository has no checks: neither the change request, nor its base branch, nor a workflow
       * file. While the host does not say so for certain, the result is `not-started`.
       */
      'none',
      /** No check has reported yet. */
      'not-started',
      'running',
      'failed',
      'passed',
      /** Nothing runs, and a check waits for a person, another service or a report that never came. */
      'waiting',
    ] as const),
    required: Type.Boolean(),
    /** Of `total`, the ones that passed or were skipped. */
    passed: Count,
    total: Count,
    /**
     * How long CI ran, as of `readAt`: the time in which at least one check ran. A check repeated
     * hours later adds only its own time. Absent when no check says when it ran.
     */
    seconds: Type.Optional(Count),
  },
  closed,
);
export type CiSummary = Static<typeof CiSummarySchema>;

export const MERGE_METHODS = ['squash', 'merge', 'rebase'] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];

/** One reason why the host does not merge yet, with its numbers when the host gives them. */
export const MergeBlockerSchema = Type.Union([
  Type.Object({ kind: Type.Literal('draft') }, closed),
  /** It has conflicts with `base`. */
  Type.Object({ kind: Type.Literal('conflict') }, closed),
  Type.Object({ kind: Type.Literal('changes-requested') }, closed),
  /** The host requires a branch with everything `base` has; `commits` are missing. */
  Type.Object(
    { kind: Type.Literal('behind'), commits: Type.Optional(Type.Integer({ minimum: 1 })) },
    closed,
  ),
  /** `approvals` is absent when their number is not what is missing, as for a code owner's. */
  Type.Object(
    {
      kind: Type.Literal('review'),
      approvals: Type.Optional(
        Type.Object({ given: Count, required: Type.Integer({ minimum: 1 }) }, closed),
      ),
    },
    closed,
  ),
  /** The host requires every conversation to be resolved. */
  Type.Object(
    { kind: Type.Literal('conversations'), unresolved: Type.Integer({ minimum: 1 }) },
    closed,
  ),
  /** The host blocks the merge, and nothing SpecFlow can read explains it. */
  Type.Object({ kind: Type.Literal('other') }, closed),
]);
export type MergeBlocker = Static<typeof MergeBlockerSchema>;

/**
 * Whether the host would merge the change request now. SpecFlow adds no rule of its own: what the
 * host allows is `ready` or `allowed-without-ci`, and what it blocks is `blocked`.
 */
export const MergeStateSchema = Type.Object(
  {
    state: closedUnion([
      /** The host allows it, and CI passed or the repository has none. */
      'ready',
      /** The host allows it although CI has not passed. `ci` says why; absent: it cannot be read. */
      'allowed-without-ci',
      /** The host does not allow it, for the reasons in `blockers`. */
      'blocked',
      /** The host still works it out; the next read may know. */
      'checking',
      /** It waits in the host's merge queue. */
      'queued',
      /** Set on the host: it merges by itself when nothing is missing. */
      'auto',
      /** The signed-in `account` may not merge in this repository. */
      'not-permitted',
      /** Part of a stack: one merge would also merge the open ones below it. */
      'stacked',
    ] as const),
    /** With `allowed-without-ci`: checks have not ended (or not started), or some failed. */
    ci: Type.Optional(closedUnion(['unfinished', 'failed'] as const)),
    /** In the order to show them. With another state than `blocked`: what is known to be missing. */
    blockers: Type.Array(MergeBlockerSchema),
    /** The newest commit: what a decision to merge is about. */
    headCommit: Type.String(),
    base: Type.String(),
    /**
     * The methods the host allows here. Empty with `via: queue`: the queue chooses. The text of a squash
     * commit has a read of its own, `SquashMessage`.
     */
    methods: Type.Array(
      Type.Object(
        {
          method: closedUnion(MERGE_METHODS),
        },
        closed,
      ),
    ),
    /** The one to offer first; absent without `methods`. */
    defaultMethod: Type.Optional(closedUnion(MERGE_METHODS)),
    /** How many commits it brings. */
    commits: Count,
    /** `queue`: a merge adds it to the host's merge queue. */
    via: closedUnion(['merge', 'queue'] as const),
    /** With `queued`: its place, from 1. */
    position: Type.Optional(Type.Integer({ minimum: 1 })),
    /** With `not-permitted`: the login on the host. */
    account: Type.Optional(Type.String()),
  },
  closed,
);
export type MergeState = Static<typeof MergeStateSchema>;

/** The one thing to say of an open change request where there is room for one, most urgent first. */
export const CHANGE_REQUEST_HEADLINES = [
  'queued',
  'ci-failed',
  'conflict',
  'changes-requested',
  'ci-running',
  'ci-not-started',
  'ci-waiting',
  'behind',
  'review',
  'conversations',
  'blocked',
  'ready',
  'ci-passed',
  'no-checks',
] as const;
export type ChangeRequestHeadline = (typeof CHANGE_REQUEST_HEADLINES)[number];

export const ChangeRequestSchema = Type.Object(
  {
    number: Type.Integer({ minimum: 1 }),
    /** As the provider writes it: `#544`, `!544`. */
    reference: Type.String(),
    title: Type.String(),
    /** Its page on the host. */
    url: Type.String(),
    state: closedUnion(['open', 'merged', 'closed'] as const),
    draft: Type.Boolean(),
    /** The branch it is merged into. */
    base: Type.String(),
    /** Its newest commit at the host. The Runtime always gives it. */
    headCommit: Type.Optional(CommitId),
    /**
     * What it brings, for the changes read of a range. Only on the reads of one Specification, and
     * only when both commits are in this repository and readable; nothing is fetched for it.
     */
    range: Type.Optional(Type.Object({ base: CommitId, head: CommitId }, closed)),
    /** How many commits the host counts in it; absent when it does not say. */
    commits: Type.Optional(Count),
    openedAt: Type.String(),
    /** When it was merged or closed. */
    endedAt: Type.Optional(Type.String()),
    /** Absent: the token may read the change request but not its checks. */
    ci: Type.Optional(CiSummarySchema),
    /**
     * Absent when it is not open, when required CI is the only thing missing (`ci` says it), and
     * with a `failure`: an old "ready" must not offer a merge.
     */
    merge: Type.Optional(MergeStateSchema),
    /**
     * Only for an open one; of a draft what CI says. Absent also when neither CI nor the merge can
     * be read.
     */
    headline: Type.Optional(closedUnion(CHANGE_REQUEST_HEADLINES)),
    /**
     * The integration branch has all the work of this open one, as of the last fetch, so it can be closed
     * without a merge. Only in the list of a branch by its name. Absent: it is not so, or not certain.
     */
    integrated: Type.Optional(
      Type.Object(
        {
          /** The commit this was confirmed for; the request to close it names it. */
          headCommit: CommitId,
          /**
           * Commits of the local branch that are neither in the change request nor in the integration
           * branch. They stay on the local branch.
           */
          localCommits: Type.Optional(Type.Integer({ minimum: 1 })),
        },
        closed,
      ),
    ),
  },
  closed,
);
export type ChangeRequest = Static<typeof ChangeRequestSchema>;

/** What a failed check says about the error, when it is more than an exit code. */
export const FailureNoteSchema = Type.Object(
  {
    message: Type.String(),
    /** For a test, usually its file and name. */
    title: Type.Optional(Type.String()),
    path: Type.Optional(Type.String()),
    line: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  closed,
);
export type FailureNote = Static<typeof FailureNoteSchema>;

export const ChangeRequestCheckSchema = Type.Object(
  {
    id: Type.String(),
    name: Type.String(),
    /**
     * The workflow or the stage it belongs to. Checks with the same name have different groups: the
     * group then also says what tells them apart, for example what started it, `CI (push)`.
     */
    group: Type.Optional(Type.String()),
    /** Without this check the change request cannot be merged. */
    required: Type.Boolean(),
    state: closedUnion([
      /** Required by the branch's rules and not reported yet. */
      'expected',
      'queued',
      'running',
      /** Waits for a person or another service. */
      'waiting',
      'passed',
      'failed',
      'cancelled',
      'skipped',
    ] as const),
    /** Its log, or its page at the service that reports it. */
    url: Type.Optional(Type.String()),
    /** Absent for a check that has not started. */
    startedAt: Type.Optional(Type.String()),
    endedAt: Type.Optional(Type.String()),
    /** Only for a failed check; absent: the log is all there is. */
    notes: Type.Optional(Type.Array(FailureNoteSchema)),
  },
  closed,
);
export type ChangeRequestCheck = Static<typeof ChangeRequestCheckSchema>;

/**
 * CI ran for long although the change request changes only `specs/`, and the `file` that defines the
 * checks names no such path. `required`: a check of it is required, so leaving out the whole file would block the
 * merge, and its jobs need a condition instead.
 */
export const CiSkipHintSchema = Type.Object(
  {
    /** The name of the file, without its folder: `ci.yml`. */
    file: Type.String(),
    /** How long the checks it defines ran. */
    seconds: Count,
    required: Type.Boolean(),
  },
  closed,
);
export type CiSkipHint = Static<typeof CiSkipHintSchema>;

const read = {
  status: Type.Literal('available'),
  provider: HostingProviderSchema,
  /** When what is shown was read; absent: nothing was read yet. */
  readAt: Type.Optional(Type.String()),
  failure: Type.Optional(HostingFailureSchema),
};

/**
 * Whether a change request can be created from the branch now. `agent-working`: commits must be
 * pushed first, and a push waits for the agent. `update-first`: the branch does not have the merge of
 * an earlier one yet, and it has new work or that is not known, so a new one would show the merged
 * changes again. `pull-first`: the remote's branch has commits that are not here. `nothing-new`:
 * there is nothing to create one for, because it has no code, or none after the merged one.
 */
export const CREATE_CHANGE_REQUEST_STATES = [
  'available',
  'agent-working',
  'update-first',
  'pull-first',
  'nothing-new',
] as const;
export type CreateChangeRequestState = (typeof CREATE_CHANGE_REQUEST_STATES)[number];

/**
 * Why SpecFlow does nothing with the change requests of a branch: the Specification is being closed, or
 * is closed, or the branch was read by its name and an active Specification has it on its own page.
 */
export const CHANGE_REQUESTS_WITHHELD = ['closing', 'closed', 'specification'] as const;

export const SpecChangeRequestsSchema = Type.Union([
  HostingUnavailableSchema,
  Type.Object(
    {
      ...read,
      /**
       * Newest first. Empty also on the integration branch, on a protected branch and on a detached
       * HEAD, which have none by definition. While a branch is rebased they are the ones of it.
       */
      changeRequests: Type.Array(ChangeRequestSchema),
      /**
       * Absent: it cannot be done here or is not known (any of them is open, whatever its base
       * is, a rebase of the branch is not finished, the repository is a fork, the caller may not push, or
       * the host could not be read).
       */
      create: Type.Optional(closedUnion(CREATE_CHANGE_REQUEST_STATES)),
      /** The Specification's integration branch: a merge into another `base` is named. */
      integration: Type.Optional(Type.String()),
      /**
       * Commits of `integration` that the branch does not have, as of the last fetch: what Update
       * branch brings. Read from Git, so it is there also with a `failure`. A merge that was not
       * fetched yet does not count. Absent: it cannot be counted.
       */
      behind: Type.Optional(Count),
      /**
       * What the caller may do in SpecFlow: `push` creates one, when `create` is there, and marks a draft
       * as ready. Whether the host's account may merge is said by `merge`. `withheld`: both are false
       * for everybody, whatever their rights are.
       */
      can: Type.Object(
        {
          push: Type.Boolean(),
          merge: Type.Boolean(),
          withheld: Type.Optional(closedUnion(CHANGE_REQUESTS_WITHHELD)),
        },
        closed,
      ),
    },
    closed,
  ),
]);
export type SpecChangeRequests = Static<typeof SpecChangeRequestsSchema>;

/** What a push has to send before a new change request can show it. */
export const CHANGE_REQUEST_PUSHES = ['new-branch', 'commits'] as const;
const Branch = Type.String({ minLength: 1, maxLength: 1024 });
/** The branch a new change request is about, as the user saw it. */
const proposed = { branch: Branch, head: CommitId, base: Branch };

const ONE_LINE_WITH_TEXT = '^[^\\r\\n]*\\S[^\\r\\n]*$';

/** GitHub takes no more; the limits of the other hosts are higher. */
const TITLE_MAX = 256;
const DESCRIPTION_MAX = 65_536;

/** What the form of a new change request starts with. */
export const NewChangeRequestSchema = Type.Union([
  HostingUnavailableSchema,
  Type.Object(
    {
      ...read,
      /** As in the list of the Specification. */
      create: Type.Optional(closedUnion(CREATE_CHANGE_REQUEST_STATES)),
      /**
       * Only with `create: available`. With a `failure` the repository's template could not be read,
       * so the description lacks it.
       */
      form: Type.Optional(
        Type.Object(
          {
            ...proposed,
            /** Absent: nothing has to be pushed. */
            push: Type.Optional(
              Type.Object({ kind: closedUnion(CHANGE_REQUEST_PUSHES), commits: Count }, closed),
            ),
            title: Type.String(),
            /** Markdown: the repository's template with the finished Tasks. */
            description: Type.String(),
          },
          closed,
        ),
      ),
    },
    closed,
  ),
]);
export type NewChangeRequest = Static<typeof NewChangeRequestSchema>;

/**
 * `branch`, `head` and `base` repeat what the form showed: others now refuse the request. `push` is
 * the push the user allowed, `push.kind` of the form. `operationId` is a new one for each attempt; the
 * stage of the creation is read by it.
 */
export const CreateChangeRequestRequestSchema = Type.Object(
  {
    operationId: CloseUuidSchema,
    ...proposed,
    push: Type.Optional(closedUnion(CHANGE_REQUEST_PUSHES)),
    /** One line with text in it. */
    title: Type.String({
      minLength: 1,
      maxLength: TITLE_MAX,
      pattern: ONE_LINE_WITH_TEXT,
    }),
    description: Type.String({ maxLength: DESCRIPTION_MAX }),
    draft: Type.Boolean(),
  },
  closed,
);
export type CreateChangeRequestRequest = Static<typeof CreateChangeRequestRequestSchema>;

export const ChangeRequestCreationParamsSchema = Type.Object(
  { specId: SpecIdSchema, operationId: CloseUuidSchema },
  closed,
);

/**
 * What a creation does now, in this order. `pushing` only when commits have to be sent: it begins with
 * the fetch of a push, which can show that the remote has them by now.
 */
export const CHANGE_REQUEST_CREATION_STAGES = [
  'checking',
  'pushing',
  'creating',
  /** The Runtime runs no such creation: it has not come yet, ended, or the Runtime was restarted. */
  'unknown',
] as const;
export type ChangeRequestCreationStage = (typeof CHANGE_REQUEST_CREATION_STAGES)[number];

/** For the progress of a creation while its request is in flight. How it ended is in its answer. */
export const ChangeRequestCreationProgressSchema = Type.Object(
  { operationId: CloseUuidSchema, stage: closedUnion(CHANGE_REQUEST_CREATION_STAGES) },
  closed,
);
export type ChangeRequestCreationProgress = Static<typeof ChangeRequestCreationProgressSchema>;

/** Enough to name a change request and to open its page. */
export const ChangeRequestReferenceSchema = Type.Object(
  {
    number: Type.Integer({ minimum: 1 }),
    reference: Type.String(),
    title: Type.String(),
    url: Type.String(),
  },
  closed,
);
export type ChangeRequestReference = Static<typeof ChangeRequestReferenceSchema>;

/** Why the host did not do what it was asked to. */
export const HOST_REFUSALS = [
  /** `failure` says what happened; the host did nothing. */
  'host-failure',
  'drafts-not-supported',
  /** The host sees no commit that `base` does not have. */
  'nothing-new',
  'base-not-found',
  'branch-not-found',
  /** It is not open any more. */
  'not-open',
  /** For a reason the host gives only as a text. */
  'refused',
] as const;
export type HostRefusal = (typeof HOST_REFUSALS)[number];

/** `pushed`: this request sent commits to the remote. They stay there whatever the result is. */
const Pushed = Type.Boolean();
const refusal = {
  reason: closedUnion(HOST_REFUSALS),
  /** With `host-failure`. */
  failure: Type.Optional(HostingFailureSchema),
};

export const CreateChangeRequestResultSchema = Type.Union([
  Type.Object(
    {
      result: Type.Literal('created'),
      pushed: Pushed,
      changeRequest: ChangeRequestReferenceSchema,
    },
    closed,
  ),
  /** One of the branch into `base` is open already, so none was created. */
  Type.Object(
    {
      result: Type.Literal('exists'),
      pushed: Pushed,
      /** Absent: the host says so, and it could not be read. */
      changeRequest: Type.Optional(ChangeRequestReferenceSchema),
    },
    closed,
  ),
  /** It surely does not exist. */
  Type.Object({ result: Type.Literal('not-created'), pushed: Pushed, ...refusal }, closed),
  /** The host was asked and did not answer. Read the list; sending it again makes no second one. */
  Type.Object({ result: Type.Literal('unknown'), pushed: Pushed }, closed),
]);
export type CreateChangeRequestResult = Static<typeof CreateChangeRequestResultSchema>;

/** `ready`: it is no draft, also when it was none before. */
export const ReadyChangeRequestResultSchema = Type.Union([
  Type.Object({ result: Type.Literal('ready') }, closed),
  Type.Object({ result: Type.Literal('not-changed'), ...refusal }, closed),
  /** The host did not answer. Sending it again is safe. */
  Type.Object({ result: Type.Literal('unknown') }, closed),
]);
export type ReadyChangeRequestResult = Static<typeof ReadyChangeRequestResultSchema>;

const decided = {
  /** `merge.headCommit` and `merge.base` the user saw. */
  headCommit: CommitId,
  base: Branch,
  /**
   * Needed with `allowed-without-ci`: the state of CI the user saw and accepted, `merge.ci`, or
   * `unknown` when that is absent. Another state now is `ci-changed`.
   */
  withoutCi: Type.Optional(closedUnion(['unfinished', 'failed', 'unknown'] as const)),
};

/**
 * The most a squash commit may have in UTF-8, its title, an empty line and its body together. GitHub
 * cuts a longer one at 65,536 without a word, so it would not be what the user saw.
 */
export const SQUASH_MESSAGE_MAX_BYTES = 65_000;
/** No control characters; line breaks are `\n`. */
const COMMIT_TITLE =
  '^[^\\u0000-\\u001f\\u007f-\\u009f]*[^\\s\\u0000-\\u001f\\u007f-\\u009f][^\\u0000-\\u001f\\u007f-\\u009f]*$';
const COMMIT_BODY = '^[^\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]*$';

/** The merge as the user saw and confirmed it. */
export const MergeChangeRequestRequestSchema = Type.Union([
  Type.Object(
    {
      ...decided,
      via: Type.Literal('merge'),
      method: Type.Literal('squash'),
      /** `SquashMessage.message` as shown: the commit gets exactly this title and body. */
      commitTitle: Type.String({ minLength: 1, maxLength: 1024, pattern: COMMIT_TITLE }),
      /** `''`: only the title. Title and body are limited together, `SQUASH_MESSAGE_MAX_BYTES`. */
      commitBody: Type.String({ pattern: COMMIT_BODY }),
    },
    closed,
  ),
  Type.Object(
    { ...decided, via: Type.Literal('merge'), method: closedUnion(['merge', 'rebase'] as const) },
    closed,
  ),
  /** The queue chooses the method and the text. */
  Type.Object({ ...decided, via: Type.Literal('queue') }, closed),
]);
export type MergeChangeRequestRequest = Static<typeof MergeChangeRequestRequestSchema>;

/** Why it was surely not merged. */
export const MERGE_REFUSALS = [
  /** `failure` says what happened; the host did nothing. */
  'host-failure',
  /** The newest commit is another one than the user saw. */
  'new-commits',
  /** The base branch, the allowed methods or the merge queue are not as the user saw them. */
  'changed',
  /** CI has not passed, and not in the way the user accepted. `changeRequest.merge.ci` says how. */
  'ci-changed',
  /** The host does not allow it: `changeRequest.merge` has the reasons, or `ci` when that is all. */
  'blocked',
  /** The host still works out whether it can be merged. */
  'checking',
  'not-open',
  /** The host refused it for a reason it gives only as a text. */
  'refused',
] as const;
export type MergeRefusal = (typeof MERGE_REFUSALS)[number];

export const MergeChangeRequestResultSchema = Type.Union([
  /** Also when it was merged already, by whomever and with whatever commit. */
  Type.Object(
    {
      result: Type.Literal('merged'),
      /** The commit that was merged, when that is known to be another one than the user confirmed. */
      headCommit: Type.Optional(CommitId),
    },
    closed,
  ),
  /** It waits in the merge queue. */
  Type.Object({ result: Type.Literal('queued') }, closed),
  Type.Object(
    {
      result: Type.Literal('not-merged'),
      reason: closedUnion(MERGE_REFUSALS),
      /** With `host-failure`. */
      failure: Type.Optional(HostingFailureSchema),
      /** As it is now, to decide again; absent when it could not be read. */
      changeRequest: Type.Optional(ChangeRequestSchema),
    },
    closed,
  ),
  /** The host runs a merge that somebody asked for with another commit or `method`. */
  Type.Object(
    { result: Type.Literal('other-merge'), method: Type.Optional(closedUnion(MERGE_METHODS)) },
    closed,
  ),
  /** Still open after two minutes; it can still be merged. Sending the same request again is safe. */
  Type.Object({ result: Type.Literal('not-confirmed') }, closed),
  /** The host does not answer, so it is not known whether it was merged. Read it again. */
  Type.Object({ result: Type.Literal('unknown') }, closed),
]);
export type MergeChangeRequestResult = Static<typeof MergeChangeRequestResultSchema>;

/** `headCommit` of `ChangeRequestSchema.integrated`: one with another newest commit is not closed. */
export const CloseChangeRequestRequestSchema = Type.Object({ headCommit: CommitId }, closed);
export type CloseChangeRequestRequest = Static<typeof CloseChangeRequestRequestSchema>;

/** Why it was surely not closed. */
export const CLOSE_REFUSALS = [
  /** `failure` says what happened; the host did nothing. */
  'host-failure',
  /** The remote could not be fetched, so what the integration branch has now is not known. */
  'not-fetched',
  /** The newest commit is another one than the user saw. */
  'new-commits',
  /** It is to be merged into another branch than the integration branch. */
  'other-base',
  /** It changes no file. */
  'empty',
  /** The integration branch does not have all of the work, or has it no longer. */
  'work-missing',
  /**
   * It cannot be told whether it has: a commit is not here, Git cannot compare them, or the integration
   * branch changed the same files since.
   */
  'not-confirmed',
  /** The host refused it for a reason it gives only as a text. */
  'refused',
] as const;
export type CloseRefusal = (typeof CLOSE_REFUSALS)[number];

export const CloseChangeRequestResultSchema = Type.Union([
  /** Closed now, or it already was. */
  Type.Object({ result: Type.Literal('closed') }, closed),
  /** Somebody merged it meanwhile. */
  Type.Object({ result: Type.Literal('merged') }, closed),
  Type.Object(
    {
      result: Type.Literal('not-closed'),
      reason: closedUnion(CLOSE_REFUSALS),
      /** With `host-failure`. */
      failure: Type.Optional(HostingFailureSchema),
    },
    closed,
  ),
  /** The host does not answer, so it is not known whether it was closed. Read it again. */
  Type.Object({ result: Type.Literal('unknown') }, closed),
]);
export type CloseChangeRequestResult = Static<typeof CloseChangeRequestResultSchema>;

export const ChangeRequestDetailsSchema = Type.Union([
  HostingUnavailableSchema,
  Type.Object(
    {
      ...read,
      /** Absent with a `failure` when nothing was read before. */
      changeRequest: Type.Optional(ChangeRequestSchema),
      /** In the provider's order. Absent: not read, or the token may not read checks. */
      checks: Type.Optional(Type.Array(ChangeRequestCheckSchema)),
      skipHint: Type.Optional(CiSkipHintSchema),
    },
    closed,
  ),
]);
export type ChangeRequestDetails = Static<typeof ChangeRequestDetailsSchema>;

/** The text of the commit a squash of one change request makes, read when the user is about to merge. */
export const SquashMessageSchema = Type.Union([
  HostingUnavailableSchema,
  Type.Object(
    {
      ...read,
      /** Absent with a `failure`: an older text could lack somebody's name. */
      message: Type.Optional(
        Type.Object(
          {
            /** The newest commit the text is about, to compare with the one a merge names. */
            headCommit: Type.String(),
            /** The title of the change request with its number. */
            commitTitle: Type.String(),
            /** Its description, then `Co-authored-by` lines. `''`: the commit has only its title. */
            commitBody: Type.String(),
            /**
             * Somebody can be missing: not all commits could be read, or there was no room for
             * more. It does not stop a squash.
             */
            authorsIncomplete: Type.Optional(Type.Literal(true)),
          },
          closed,
        ),
      ),
    },
    closed,
  ),
]);
export type SquashMessage = Static<typeof SquashMessageSchema>;

/**
 * The one a Specification is about, of the change requests of its branch, newest first: the open one,
 * also when a newer one is merged or closed; without an open one the newest.
 */
export const currentChangeRequest = <T extends Pick<ChangeRequest, 'state'>>(
  changeRequests: readonly T[],
): T | undefined => changeRequests.find(({ state }) => state === 'open') ?? changeRequests[0];

/** The `currentChangeRequest` of each active Specification the caller may see that has one. */
export const ChangeRequestOverviewSchema = Type.Union([
  HostingUnavailableSchema,
  Type.Object(
    {
      ...read,
      specifications: Type.Array(
        Type.Object(
          {
            specId: Type.String(),
            changeRequest: ChangeRequestSchema,
            /** The Specification's integration branch: a merge into another `base` is named. */
            integration: Type.Optional(Type.String()),
          },
          closed,
        ),
      ),
    },
    closed,
  ),
]);
export type ChangeRequestOverview = Static<typeof ChangeRequestOverviewSchema>;

/**
 * `CHANGE_REQUEST_NOT_FOUND`: the host has none with this number, or it is not one of the
 * Specification's branch. `SPEC_NOT_FOUND`: no Specification has the id. Otherwise a code of the branch
 * update (`BRANCH_UPDATE_*`).
 */
export const ChangeRequestErrorSchema = Type.Object(
  {
    error: Type.String(),
    code: Type.String(),
    message: Type.Optional(Type.String()),
    reason: Type.Optional(Type.String()),
  },
  { $id: 'ChangeRequestError', additionalProperties: false },
);
export type ChangeRequestError = Static<typeof ChangeRequestErrorSchema>;
