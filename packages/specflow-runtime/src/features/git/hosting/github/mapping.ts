import { posix } from 'node:path';

import type {
  ChangeRequestCheck,
  ChangeRequestReference,
  FailureNote,
} from '@nevo/specflow-contracts/specs';

import { summarizeChecks } from '../ci-summary';
import { missingCi } from '../merge-rule';
import type {
  HostedChangeRequest,
  HostedCheck,
  HostedMergedChange,
  HostedOpenChange,
  HostedRepository,
} from '../port';
import { httpsLink, plainLine, plainText } from '../untrusted';
import type {
  CheckRun,
  ChecksPage,
  MergedPullRequest,
  OpenPullRequest,
  PullRequest,
  StatusContext,
} from './answers';
import { mergeAnswerOf } from './merge';

const NAME_MAX = 200;
const TITLE_MAX = 300;
const PATH_MAX = 500;
const MESSAGE_MAX = 2000;
const NOTES_MAX = 5;

/** The text comes from GitHub: only a plain file name of this folder is ever read in a checkout. */
const WORKFLOW_FILE = /^\.github\/workflows\/[\w-][\w.-]*\.ya?ml$/u;
/** GitHub gives the messages of the job itself, not of a file, this path. */
const JOB_PATH = '.github';
/** Messages of the job that say no more than "failed". */
const NOTHING_SAID = [
  /^Process completed with exit code/iu,
  /^The process '.*' failed with exit code/iu,
  // Turborepo repeats the whole command.
  /^command \(.*exited \(\d+\)$/isu,
];

/** Made here from what is configured, not taken from an answer. */
export const referenceOf = (
  number: number,
  title: string,
  { host, path }: HostedRepository,
): ChangeRequestReference => ({
  number,
  reference: `#${String(number)}`,
  title: plainLine(title, TITLE_MAX),
  url: `https://${host}/${path}/pull/${String(number)}`,
});

export function changeRequestOf(
  pull: PullRequest,
  repository: HostedRepository,
): HostedChangeRequest {
  const endedAt = pull.state === 'OPEN' ? undefined : timeOf(pull.closedAt);

  return {
    ...referenceOf(pull.number, pull.title, repository),
    state: pull.state === 'OPEN' ? 'open' : pull.state === 'MERGED' ? 'merged' : 'closed',
    draft: pull.isDraft,
    base: plainLine(pull.baseRefName, NAME_MAX),
    ...(pull.commits.totalCount === undefined ? {} : { commits: pull.commits.totalCount }),
    openedAt: timeOf(pull.createdAt) ?? new Date(0).toISOString(),
    ...(endedAt !== undefined ? { endedAt } : {}),
    branch: pull.headRefName,
    headCommit: pull.headRefOid,
    headRef: headRefOf(pull.number),
    baseCommit: pull.baseRefOid,
    ...(pull.state === 'MERGED' && pull.mergeCommit ? { mergeCommit: pull.mergeCommit.oid } : {}),
  };
}

/** One of all open ones. `none`: the repository surely has no checks. */
export function openChangeOf(
  pull: OpenPullRequest,
  repository: HostedRepository,
  checks: readonly HostedCheck[] | undefined,
  now: number,
  none: boolean,
): HostedOpenChange {
  const { author } = pull;
  const ci = checks && summarizeChecks(checks, now, none);
  const others = ci?.result === 'passed' ? missingCi(ci, checks)?.ci : undefined;

  return {
    ...referenceOf(pull.number, pull.title, repository),
    draft: pull.isDraft,
    branch: pull.headRefName,
    fork: pull.isCrossRepository,
    base: pull.baseRefName,
    headCommit: pull.headRefOid,
    ...(author ? { author: plainLine(author.login, NAME_MAX) } : {}),
    openedAt: timeOf(pull.createdAt) ?? new Date(0).toISOString(),
    ...(ci ? { ci } : {}),
    ...(others ? { othersCi: others } : {}),
    merge: mergeAnswerOf(pull),
  };
}

export const mergedChangeOf = (
  pull: MergedPullRequest,
  repository: HostedRepository,
): HostedMergedChange => ({
  ...referenceOf(pull.number, pull.title, repository),
  base: pull.baseRefName,
  headCommit: pull.headRefOid,
  headRef: headRefOf(pull.number),
  ...(pull.mergeCommit ? { mergeCommit: pull.mergeCommit.oid } : {}),
});

/** GitHub keeps it also after the branch was deleted. */
const headRefOf = (number: number) => `refs/pull/${String(number)}/head`;

/** The names of the checks the base branch requires, from every place that can say so. */
export function requiredChecks({ baseRef }: PullRequest): ReadonlySet<string> {
  const { requiresStatusChecks = false, requiredStatusCheckContexts: classic } =
    baseRef?.branchProtectionRule ?? {};

  return new Set([
    ...(baseRef?.rules?.nodes ?? []).flatMap(
      (rule) => rule?.parameters?.requiredStatusChecks?.map(({ context }) => context) ?? [],
    ),
    ...(requiresStatusChecks ? (classic ?? []) : []),
    ...(baseRef?.refUpdateRule?.requiredStatusCheckContexts ?? []),
  ]);
}

/**
 * The checks of the newest commit. Of a check that ran twice the newer one counts. A required check
 * without a report is `expected`, but only while the pull request is open: the rules may have
 * changed since an older one ended.
 */
export const checksOf = (
  pull: PullRequest,
  contexts: ChecksPage['nodes'],
): readonly HostedCheck[] => reportedChecks(contexts, requiredChecks(pull), pull.state === 'OPEN');

/** The checks among `contexts`; with `expects` also each required one that has not reported. */
export function reportedChecks(
  contexts: ChecksPage['nodes'],
  required: ReadonlySet<string>,
  expects: boolean,
): readonly HostedCheck[] {
  const newest = new Map<string, CheckRun | StatusContext>();
  for (const context of contexts) {
    if (context === null) {
      continue;
    }

    const key = keyOf(context);
    const known = newest.get(key);
    if (known === undefined || isNewer(context, known)) {
      newest.set(key, context);
    }
  }

  const counted = [...newest.values()];
  const reported = counted.map((context) =>
    context.__typename === 'CheckRun'
      ? runOf(context, required, groupOf(context, counted))
      : statusOf(context, required),
  );
  const names = new Set(counted.map(nameOf));
  const missing = expects ? [...required].filter((name) => !names.has(name)) : [];

  return [
    ...reported,
    ...missing.map((name): HostedCheck => ({
      id: `expected:${plainLine(name, NAME_MAX)}`,
      name: plainLine(name, NAME_MAX),
      required: true,
      state: 'expected',
    })),
  ];
}

const nameOf = (context: CheckRun | StatusContext) =>
  context.__typename === 'CheckRun' ? context.name : context.context;

/**
 * The same check: the same name of the same workflow started by the same event, or of the same app
 * without one. A run for the push and one for the pull request are two checks: both count on GitHub.
 */
function keyOf(context: CheckRun | StatusContext): string {
  if (context.__typename === 'StatusContext') {
    return JSON.stringify(['status', context.context]);
  }

  const { app, workflowRun } = context.checkSuite ?? {};

  return JSON.stringify([
    workflowRun?.file?.path ?? workflowRun?.workflow?.name ?? app?.databaseId ?? null,
    workflowRun?.event ?? null,
    context.name,
  ]);
}

/**
 * The workflow of a check. When another check has the same name and workflow name, also what tells
 * them apart: `CI (push)`, `CI (nightly.yml)`, or the app of a check without a workflow.
 */
function groupOf(run: CheckRun, all: readonly (CheckRun | StatusContext)[]): string | undefined {
  const workflowOf = (context: CheckRun | StatusContext) =>
    context.__typename === 'CheckRun' ? context.checkSuite?.workflowRun : undefined;
  const own = workflowOf(run);
  const twins = all.filter(
    (other) =>
      other !== run &&
      nameOf(other) === run.name &&
      workflowOf(other)?.workflow?.name === own?.workflow?.name,
  );
  if (twins.length === 0) {
    return own?.workflow?.name;
  }

  if (!own) {
    return run.checkSuite?.app?.name ?? undefined;
  }

  const file = own.file?.path;
  const differs = [
    ...(file && twins.some((twin) => workflowOf(twin)?.file?.path !== file)
      ? [posix.basename(file)]
      : []),
    ...(twins.some((twin) => workflowOf(twin)?.event !== own.event) ? [own.event] : []),
  ];

  return [own.workflow?.name, differs.length > 0 ? `(${differs.join(', ')})` : undefined]
    .filter(Boolean)
    .join(' ');
}

function isNewer(context: CheckRun | StatusContext, known: CheckRun | StatusContext): boolean {
  if (context.__typename !== 'CheckRun' || known.__typename !== 'CheckRun') {
    return false;
  }

  const age =
    Date.parse(context.startedAt ?? '') - Date.parse(known.startedAt ?? '') ||
    (context.databaseId ?? 0) - (known.databaseId ?? 0);

  return age > 0;
}

function runOf(
  run: CheckRun,
  required: ReadonlySet<string>,
  group: string | undefined,
): HostedCheck {
  const state = stateOfRun(run);
  const definition = run.checkSuite?.workflowRun?.file?.path;
  // A queued run "starts" when it was queued, and a skipped one can end before it starts.
  const ran = ['running', 'passed', 'failed', 'cancelled'].includes(state);
  const startedAt = ran ? timeOf(run.startedAt) : undefined;
  const endedAt = ran && state !== 'running' ? timeOf(run.completedAt) : undefined;
  const url = httpsLink(run.detailsUrl);
  const notes = state === 'failed' ? notesOf(run) : [];

  return {
    id: run.databaseId == null ? keyOf(run) : String(run.databaseId),
    name: plainLine(run.name, NAME_MAX),
    ...(group ? { group: plainLine(group, NAME_MAX) } : {}),
    ...(definition !== undefined && WORKFLOW_FILE.test(definition) ? { definition } : {}),
    required: run.isRequired === true || required.has(run.name),
    state,
    ...(mayGrow(run) ? { moreMayCome: true } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(endedAt !== undefined ? { endedAt } : {}),
    ...(notes.length > 0 ? { notes } : {}),
  };
}

/** A suite that waits for a person may never end; what it waits with is a check of its own. */
const mayGrow = ({ checkSuite }: CheckRun): boolean =>
  checkSuite != null && checkSuite.status !== 'COMPLETED' && checkSuite.status !== 'WAITING';

function statusOf(status: StatusContext, required: ReadonlySet<string>): HostedCheck {
  const url = httpsLink(status.targetUrl);

  return {
    id: `status:${plainLine(status.context, NAME_MAX)}`,
    name: plainLine(status.context, NAME_MAX),
    required: status.isRequired === true || required.has(status.context),
    state: stateOfStatus(status.state),
    ...(url !== undefined ? { url } : {}),
  };
}

function stateOfRun({ status, conclusion }: CheckRun): ChangeRequestCheck['state'] {
  switch (status) {
    case 'COMPLETED':
      break;
    case 'IN_PROGRESS':
      return 'running';
    case 'WAITING':
      return 'waiting';
    default:
      return 'queued';
  }

  switch (conclusion) {
    case 'SUCCESS':
    case 'NEUTRAL':
      return 'passed';
    case 'SKIPPED':
      return 'skipped';
    case 'CANCELLED':
    case 'STALE':
      return 'cancelled';
    case 'ACTION_REQUIRED':
      return 'waiting';
    default:
      // FAILURE, TIMED_OUT, STARTUP_FAILURE, and anything new: never a false green.
      return 'failed';
  }
}

/** A pending status belongs to another service, which may never end it. */
function stateOfStatus(state: string): ChangeRequestCheck['state'] {
  switch (state) {
    case 'SUCCESS':
      return 'passed';
    case 'PENDING':
      return 'waiting';
    case 'EXPECTED':
      return 'expected';
    default:
      return 'failed';
  }
}

/** Messages about files say what is wrong; without one, what the job says, when it says anything. */
function notesOf({ annotations }: CheckRun): FailureNote[] {
  const errors = (annotations?.nodes ?? []).filter(
    (note) => note?.annotationLevel === 'FAILURE' && note.message.trim() !== '',
  );
  const ofFiles = errors.filter((note) => note!.path !== JOB_PATH);
  const useful =
    ofFiles.length > 0
      ? ofFiles
      : errors.filter(
          (note) => !NOTHING_SAID.some((pattern) => pattern.test(note!.message.trim())),
        );

  return useful.slice(0, NOTES_MAX).map((note) => {
    const { path, title, message, location } = note!;
    const line = location?.start.line;

    return {
      message: plainText(message, MESSAGE_MAX),
      ...(title ? { title: plainLine(title, TITLE_MAX) } : {}),
      ...(path !== JOB_PATH ? { path: plainLine(path, PATH_MAX) } : {}),
      ...(path !== JOB_PATH && line !== undefined && line > 0 ? { line } : {}),
    };
  });
}

function timeOf(value: string | null | undefined): string | undefined {
  const time = Date.parse(value ?? '');

  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}
