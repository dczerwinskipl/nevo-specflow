import type { MergeFacts } from '../merge-rule';
import { squashTitle } from '../squash-text';
import { plainLine } from '../untrusted';
import type { About, AnswerErrors, PullRequest } from './answers';

const LOGIN_MAX = 100;

/** GitHub's name of each method, in the order they are offered. */
const METHODS = [
  ['SQUASH', 'squash', 'squashMergeAllowed'],
  ['MERGE', 'merge', 'mergeCommitAllowed'],
  ['REBASE', 'rebase', 'rebaseMergeAllowed'],
] as const;

/** What GitHub says about merging `pull`, for the merge rule. `body`: of a squash commit, when read. */
export function mergeFactsOf(
  pull: PullRequest,
  { about, viewer }: About,
  body?: string,
): MergeFacts {
  const rules = rulesOf(pull);
  const viaQueue = pull.isMergeQueueEnabled === true;
  const methods = viaQueue ? [] : methodsOf(pull, about, rules, body);
  const preferred = METHODS.find(([name]) => name === about?.viewerDefaultMergeMethod)?.[1];
  const conflict = pull.mergeable === 'CONFLICTING' || pull.mergeStateStatus === 'DIRTY';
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

function methodsOf(
  { title, number }: PullRequest,
  about: About['about'],
  { linear, methods }: BaseRules,
  body: string | undefined,
): MergeFacts['methods'] {
  return METHODS.filter(
    ([name, method, setting]) =>
      about?.[setting] === true &&
      methods.every((allowed) => allowed.includes(name)) &&
      !(linear && method === 'merge'),
  ).map(([, method]) => ({
    method,
    ...(method === 'squash'
      ? {
          commitTitle: squashTitle({ title, reference: `#${String(number)}` }),
          ...(body !== undefined ? { commitBody: body } : {}),
        }
      : {}),
  }));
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
