import type { CloseStanding, PublicBranchRequest, PublicClosing } from '@nevo/specflow-engine';

import { specsCommandLine } from './command-line';

/** What a closing waits for, one thing at a time; `reason`, files and output follow it. */
const STANDINGS: Readonly<Record<CloseStanding['kind'], string>> = {
  'not-fetched': 'The remote cannot be read.',
  'push-refused': 'The archive could not be pushed.',
  'request-refused': 'The Git host did not open the pull request.',
  'ci-running': 'Its CI has not finished.',
  'ci-silent': 'Its CI did not start, or a check waits for somebody. Look at the pull request.',
  'ci-failed': 'Its CI failed.',
  'ci-unknown': 'Your account of the Git host cannot read its CI.',
  review: 'It needs a review.',
  'host-rules': 'A rule of the repository blocks the merge.',
  'merge-by-hand': 'Merge it at the Git host.',
  'merge-refused': 'The Git host refused the merge.',
  'host-silent': 'The Git host does not answer.',
  'signed-out': 'Sign in to the Git host.',
  'no-access': 'Your account has no access to the repository.',
  'git-failed': 'Git could not read what it needs.',
  'specification-changed-in-main':
    'The integration branch has another version of the Specification.',
  'other-changes': 'The pull request has other changes than the archive.',
  'other-base': 'The pull request goes into another branch.',
  'request-closed': 'The pull request was closed.',
  'merge-not-in-main': 'The pull request is merged, and the integration branch does not have it.',
  'files-changed': 'The files of the Specification changed in the worktree.',
  'not-allowed': 'The person who closes it has no right to it any more.',
  'main-not-level': 'The local integration branch cannot be brought up to date.',
};

const BRANCH_REQUEST: Readonly<Record<NonNullable<PublicBranchRequest['outcome']>, string>> = {
  closed: 'closed',
  'new-commits': 'left open, it has new commits',
  'not-closed': 'not known to be closed, check it there',
};

/** The pull request of the branch itself, which was still open although its work is merged. */
export const branchRequestLine = ({ number, url, outcome }: PublicBranchRequest): string =>
  `Pull request of the branch #${String(number)}: ${url} (${
    outcome === undefined ? 'closed after the archive is merged' : BRANCH_REQUEST[outcome]
  })`;

/** How a Close through a pull request stands after one pass of the CLI, and how it goes on. */
export function closingLines(
  title: string,
  { specId, changeRequest, branchRequest, standing, closedAt, isCancelling }: PublicClosing,
  projectRoot: string | undefined,
): string[] {
  return [
    closedAt !== undefined
      ? 'Closed. The local integration branch does not have the archive yet.'
      : `${title}: ${isCancelling ? 'being cancelled' : 'waiting for its pull request'}`,
    ...(changeRequest
      ? [`Pull request #${String(changeRequest.number)}: ${changeRequest.url}`]
      : []),
    ...(branchRequest ? [branchRequestLine(branchRequest)] : []),
    ...(standing ? standingLines(standing) : []),
    'A running SpecFlow goes on with it. Without one: ' +
      specsCommandLine(projectRoot, 'close', specId, '--resume'),
  ];
}

function standingLines({ kind, reason, paths = [], count, detail, retryAt }: CloseStanding) {
  const more = (count ?? 0) - paths.length;

  return [
    STANDINGS[kind] + (reason === undefined ? '' : ` (${reason})`),
    ...paths.map((path) => '  ' + path),
    ...(paths.length > 0 && more > 0 ? [`  and ${String(more)} more`] : []),
    ...(detail === undefined ? [] : [detail]),
    ...(retryAt === undefined ? [] : [`The Git host is not asked again before ${retryAt}.`]),
  ];
}
