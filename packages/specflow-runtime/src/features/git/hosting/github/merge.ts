import type { MergeFacts } from '../merge-rule';
import type { HostedOpenChange } from '../port';
import { plainLine } from '../untrusted';
import type { About, AnswerErrors, PullRequest } from './answers';
import { PAGE } from './queries';

const LOGIN_MAX = 100;

/** GitHub's name of each method, in the order they are offered. */
const METHODS = [
  ['SQUASH', 'squash', 'squashMergeAllowed'],
  ['MERGE', 'merge', 'mergeCommitAllowed'],
  ['REBASE', 'rebase', 'rebaseMergeAllowed'],
] as const;

type MergeStatus = Pick<PullRequest, 'mergeable' | 'mergeStateStatus'>;

/** What GitHub says about merging `pull`, for the merge rule. */
export function mergeFactsOf(pull: PullRequest, { about, viewer }: About): MergeFacts {
  const rules = rulesOf(pull);
  const viaQueue = pull.isMergeQueueEnabled === true;
  const methods = viaQueue ? [] : methodsOf(about, rules);
  const preferred = METHODS.find(([name]) => name === about?.viewerDefaultMergeMethod)?.[1];
  const conflict = isConflicting(pull);
  const behindBy = pull.baseRef?.compare?.behindBy ?? 0;
  const position = pull.mergeQueueEntry?.position ?? 0;

  return {
    headCommit: pull.headRefOid,
    methods,
    ...(methods.length > 0
      ? {
          // GitHub's default is the method used last, so it may not be allowed here.
          defaultMethod: (methods.find(({ method }) => method === preferred) ?? methods[0]!).method,
        }
      : {}),
    commits: pull.commits.totalCount ?? 0,
    via: viaQueue ? 'queue' : 'merge',
    verdict: conflict ? 'refused' : verdictOf(pull.mergeStateStatus),
    stacked: pull.stack != null,
    ...(pull.mergeQueueEntry ? { queued: position > 0 ? { position } : {} } : {}),
    auto: pull.autoMergeRequest != null,
    // Any other value, and none, is not a "no": GitHub still refuses what it does not allow.
    ...(['READ', 'TRIAGE'].includes(about?.viewerPermission ?? '')
      ? { notPermitted: viewer ? { account: plainLine(viewer.login, LOGIN_MAX) } : {} }
      : {}),
    conflict,
    changesRequested: pull.reviewDecision === 'CHANGES_REQUESTED',
    // BLOCKED hides BEHIND, so it is also worked out from the rule.
    ...(pull.mergeStateStatus === 'BEHIND' || (rules.upToDate && behindBy > 0)
      ? { behind: behindBy > 0 ? { commits: behindBy } : {} }
      : {}),
    ...(pull.reviewDecision === 'REVIEW_REQUIRED'
      ? { review: approvalsOf(pull, rules.approvals) }
      : {}),
    unresolved: rules.resolved
      ? (pull.reviewThreads?.nodes ?? []).filter((thread) => thread?.isResolved === false).length
      : 0,
  };
}

const isConflicting = ({ mergeable, mergeStateStatus }: MergeStatus) =>
  mergeable === 'CONFLICTING' || mergeStateStatus === 'DIRTY';

/** The same answer without its reasons, but for a conflict. */
export const mergeAnswerOf = (pull: MergeStatus): HostedOpenChange['merge'] =>
  isConflicting(pull) ? 'conflict' : verdictOf(pull.mergeStateStatus);

/** `mergeStateStatus`: https://docs.github.com/en/graphql/reference/enums#mergestatestatus */
function verdictOf(status: PullRequest['mergeStateStatus']): MergeFacts['verdict'] {
  switch (status) {
    case 'CLEAN':
    case 'HAS_HOOKS':
    case 'UNSTABLE': // A check that is not required has not passed.
      return 'allowed';
    case 'BLOCKED':
    case 'BEHIND':
    case 'DIRTY':
    case 'DRAFT':
      return 'refused';
    default:
      return 'unknown';
  }
}

interface BaseRules {
  readonly upToDate: boolean;
  readonly resolved: boolean;
  readonly linear: boolean;
  readonly approvals: number;
  /** Of each ruleset that limits them, in GitHub's names. */
  readonly methods: readonly (readonly string[])[];
}

/** The rules of the base branch, from every place that can say one. */
function rulesOf({ baseRef }: PullRequest): BaseRules {
  const rules = (baseRef?.rules?.nodes ?? []).flatMap((rule) => (rule ? [rule] : []));
  const parameters = rules.flatMap((rule) => (rule.parameters ? [rule.parameters] : []));
  const classic = baseRef?.branchProtectionRule;
  const update = baseRef?.refUpdateRule;

  return {
    upToDate:
      parameters.some((rule) => rule.strictRequiredStatusChecksPolicy === true) ||
      (classic?.requiresStatusChecks === true && classic.requiresStrictStatusChecks === true),
    resolved:
      parameters.some((rule) => rule.requiredReviewThreadResolution === true) ||
      classic?.requiresConversationResolution === true ||
      update?.requiresConversationResolution === true,
    linear:
      rules.some(({ type }) => type === 'REQUIRED_LINEAR_HISTORY') ||
      classic?.requiresLinearHistory === true ||
      update?.requiresLinearHistory === true,
    approvals: Math.max(
      ...parameters.map((rule) => rule.requiredApprovingReviewCount ?? 0),
      classic?.requiredApprovingReviewCount ?? 0,
      update?.requiredApprovingReviewCount ?? 0,
    ),
    methods: parameters.flatMap(({ allowedMergeMethods }) =>
      allowedMergeMethods ? [allowedMergeMethods] : [],
    ),
  };
}

/** The number is left out when enough approved: then a certain person's review is missing. */
function approvalsOf(
  { latestOpinionatedReviews }: PullRequest,
  required: number,
): NonNullable<MergeFacts['review']> {
  const given = (latestOpinionatedReviews?.nodes ?? []).filter(
    (review) => review?.state === 'APPROVED',
  ).length;

  return given < required ? { given, required } : 'without-count';
}

function methodsOf(about: About['about'], { linear, methods }: BaseRules): MergeFacts['methods'] {
  return METHODS.filter(
    ([name, method, setting]) =>
      about?.[setting] === true &&
      methods.every((allowed) => allowed.includes(name)) &&
      !(linear && method === 'merge'),
  ).map(([, method]) => ({ method }));
}

/**
 * Whether the repository surely has no checks. A part GitHub left out is not a "no": the result is
 * then that CI has not started.
 */
export function hasNoChecks(pull: PullRequest, { about }: About, errors: AnswerErrors): boolean {
  const reported = [
    ...(pull.earlier?.nodes ?? []).map((node) => node?.commit),
    pull.baseRef?.target,
  ].some((commit) => commit?.statusCheckRollup != null);
  const left = errors.some(({ path }) =>
    ['earlier', 'target', 'workflows', 'about'].some((part) => path?.includes(part)),
  );

  return !reported && !left && !about?.workflows;
}

/** The rules of a ruleset that never wait for the result of a run. Any other one may. */
const RULES_WITHOUT_RUNS: ReadonlySet<string> = new Set([
  'CREATION',
  'UPDATE',
  'DELETION',
  'NON_FAST_FORWARD',
  'REQUIRED_LINEAR_HISTORY',
  'REQUIRED_SIGNATURES',
  'REQUIRED_REVIEW_THREAD_RESOLUTION',
  'PULL_REQUEST',
  'COPILOT_CODE_REVIEW',
  'COMMIT_MESSAGE_PATTERN',
  'COMMIT_AUTHOR_EMAIL_PATTERN',
  'COMMITTER_EMAIL_PATTERN',
  'BRANCH_NAME_PATTERN',
  'TAG_NAME_PATTERN',
  'FILE_PATH_RESTRICTION',
  'MAX_FILE_PATH_LENGTH',
  'FILE_EXTENSION_RESTRICTION',
  'MAX_FILE_SIZE',
]);

/**
 * Whether GitHub surely merges `pull`, which reported no check, without one. Two answers have to agree:
 *
 * - CLEAN. With a run that waits for an approval, which is not in the list of checks, it is UNSTABLE,
 *   and with a required check that is missing BLOCKED.
 * - The rules, all of them read. The names of required checks are checks themselves (`expected`), so
 *   what is left are rules that wait for something else, such as a merge queue or a required workflow.
 *   An account without the right to read `branchProtectionRule` gets `null` or FORBIDDEN there, and the
 *   same names in `refUpdateRule`; any other error hides them. One without a path can be about
 *   anything.
 */
export function requiresNoChecks(pull: PullRequest, errors: AnswerErrors): boolean {
  const rules = pull.baseRef?.rules?.nodes;

  return (
    ['CLEAN', 'HAS_HOOKS'].includes(pull.mergeStateStatus ?? '') &&
    pull.isMergeQueueEnabled === false &&
    rules != null &&
    rules.length < PAGE &&
    rules.every((rule) => rule?.type != null && RULES_WITHOUT_RUNS.has(rule.type)) &&
    !errors.some(
      ({ type, path }) =>
        !path?.length || (path.includes('branchProtectionRule') && type !== 'FORBIDDEN'),
    )
  );
}
