import type { CiSummary, HostingProvider, MergeBlocker } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import type { PullRequestList } from '../repository/model/model';

/** The texts of the CI/CD page and of its dialogs, by what they say. */

/** Which branch it goes into. */
export const intoText = (base: string, { term }: HostingProvider): Message =>
  message(`git.changeRequests.page.into.${term}`, { base });

/** The commit that the result of CI is about. The text has a `<code>` around it. */
export const commitText = (
  commit: string,
  { isNewest, provider }: { readonly isNewest: boolean; readonly provider: HostingProvider },
): Message =>
  message(
    isNewest
      ? `git.changeRequests.page.newestCommit.${provider.term}`
      : 'git.changeRequests.page.ofCommit',
    { commit: commit.slice(0, 7) },
  );

/** How many commits it has: an open one, a merged one, and one that was closed without a merge. */
export function contentsText(
  state: 'open' | 'merged' | 'closed',
  count: number,
  { term }: HostingProvider,
): Message {
  switch (state) {
    case 'open':
      return message(`git.changeRequests.page.contains.${term}`, { count });
    case 'merged':
      return message('git.changeRequests.page.merged', { count });
    case 'closed':
      return message(`git.changeRequests.page.contained.${term}`, { count });
  }
}

type CannotMerge =
  | 'no-permission'
  | Exclude<MergeBlocker['kind'], 'conflict'>
  | `ci-${Exclude<CiSummary['result'], 'passed' | 'none'>}`;

/** The first reason against a merge, in one line. */
export function cannotMergeText(
  reason: CannotMerge | 'conflict',
  { base, provider }: { readonly base: string; readonly provider: HostingProvider },
): Message {
  return reason === 'conflict'
    ? message('git.page.pulls.conflict', { base })
    : message(`git.changeRequests.page.cannotMerge.${reason}`, { base, provider: provider.name });
}

/** Why SpecFlow offers nothing to anybody; `undefined`: it is about the rights of this person. */
export const withheldText = (reason: PullRequestList['can']['withheld']): Message | undefined =>
  reason === 'closing'
    ? message('git.page.cause.closing')
    : reason === 'closed'
      ? message('workflowExecution.close.closedLine')
      : undefined;

/** The account that SpecFlow asks the host with has no right to merge there. */
export const accountCannotText = (account: string | undefined, { id }: HostingProvider): Message =>
  account === undefined
    ? message(`git.changeRequests.page.thisAccountCannot.${id}`)
    : message(`git.changeRequests.page.accountCannot.${id}`, { account });

/** The host did not say it, or what it said is old. */
export const mergeUnknownText = ({ term }: HostingProvider): Message =>
  message(`git.changeRequests.page.mergeUnknown.${term}`);

/** `all`: nothing tells the required ones from the others. */
export const checksTitle = (group: 'required' | 'other' | 'all'): Message =>
  message(`git.changeRequests.page.checks.${group}`);

/** A folded list of checks; `havePassed`: none of the hidden ones needs a look. */
export const moreChecksText = (count: number, havePassed: boolean): Message => {
  const more = message('git.changeRequests.page.moreChecks', { count });

  return havePassed
    ? message('git.page.pulls.beside', {
        first: more,
        second: message('git.changeRequests.page.allPassed'),
      })
    : more;
};

export const FEWER_CHECKS = message('git.changeRequests.page.fewerChecks');

/** The panel with the details of one check. */
export const CHECK_DETAILS = {
  title: message('git.changeRequests.page.details.title'),
  gone: message('git.changeRequests.page.details.gone'),
  goneText: message('git.changeRequests.page.details.goneText'),
  workflow: message('git.changeRequests.page.details.workflow'),
  required: message('git.changeRequests.page.details.required'),
  yes: message('git.changeRequests.page.details.yes'),
  no: message('git.changeRequests.page.details.no'),
  start: message('git.changeRequests.page.details.start'),
  end: message('git.changeRequests.page.details.end'),
} as const;

/** The list of what a pull request leaves out, in the dialogs. */
export const LEFT_OUT = {
  commits: message('git.changeRequests.page.leftOut.commits'),
  files: message('git.changeRequests.page.leftOut.files'),
  hide: message('git.changeRequests.page.leftOut.hide'),
  open: message('git.changeRequests.page.leftOut.open'),
} as const;

/** Said beside what a merge leaves out. */
export const AGENT_ADDS = message('git.page.cause.agent-alone');

/** What a list that ends with its twentieth row still has. */
export const moreLeftOutText = (count: number): Message =>
  message('git.changeRequests.page.leftOut.more', { count });

export const mergeDialogTitle = (reference: string, base: string): Message =>
  message('git.changeRequests.mergeDialog.titleInto', { reference, base });
