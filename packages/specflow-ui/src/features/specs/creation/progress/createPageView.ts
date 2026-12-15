import type { CreateSpecRequest } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import type { CreateFailure, UncertainCause } from '../errors/createFailure';
import type { CreateOperationState } from '../operation/createOperationReducer';
import type { CreateSettingsFacts, FactWorkspace } from '../workspace/model/createFacts';

/**
 * What the progress page shows, derived from the operation state (never stored):
 * - `working`: the request is being sent or the operation runs (steps, calm status);
 * - `completed`: the specification exists (success state, then it opens);
 * - `refused`: a definite failure, nothing the operation changed is left open (back to the form);
 * - `unknown`: the outcome is not confirmed (or needs recovery): only a check of the same
 *   operation is offered, never a second create;
 * - `not-found`: the page was opened for an operation the server does not know.
 */
export type CreatePageView = 'working' | 'completed' | 'refused' | 'unknown' | 'not-found';

export function createPageView(
  state: Pick<CreateOperationState, 'phase'>,
  unknownOperation: boolean,
): CreatePageView {
  if (unknownOperation) {
    return 'not-found';
  }

  switch (state.phase) {
    case 'completed':
      return 'completed';
    case 'failed':
      return 'refused';
    case 'outcome-unknown':
    case 'recovery-required':
      return 'unknown';
    default:
      return 'working';
  }
}

const headingKeys = {
  working: 'create.page.heading.working',
  completed: 'create.page.heading.completed',
  refused: 'create.page.heading.refused',
  unknown: 'create.page.heading.unknown',
  'not-found': 'create.page.heading.notFound',
} as const satisfies Record<CreatePageView, string>;

/** The same headings with the specification name; used whenever the name is known. */
const namedHeadingKeys = {
  working: 'create.page.heading.workingNamed',
  completed: 'create.page.heading.completedNamed',
  refused: 'create.page.heading.refusedNamed',
  unknown: 'create.page.heading.unknownNamed',
} as const satisfies Partial<Record<CreatePageView, string>>;

/** The page heading: the state, with the specification name when it is known. */
export function createPageHeading(view: CreatePageView, name: string | undefined): Message {
  return name && view !== 'not-found'
    ? message(namedHeadingKeys[view], { name })
    : message(headingKeys[view]);
}

/** Refusals that happen before anything is done: the page may say nothing was created. */
const nothingCreatedKinds: ReadonlySet<CreateFailure['kind']> = new Set([
  'branch-exists',
  'branch-invalid',
  'stale',
  'base-config-missing',
  'name-conflict',
  'name-invalid',
  'offline',
  'forbidden',
  'unauthenticated',
  'branch-protected',
  'commit-blocked',
  'catalogue-stale',
]);

const unconfirmedKeys = {
  busy: 'create.page.status.unconfirmed.busy',
  lost: 'create.page.status.unconfirmed.lost',
  'no-answer': 'create.page.status.unconfirmed.noAnswer',
} as const satisfies Record<UncertainCause, string>;

/** What the page needs to say what is going on now. */
export interface CreateStatusInput {
  readonly view: CreatePageView;
  readonly failure: CreateFailure | null;
  /** The operation has run a long while without finishing. */
  readonly stillWorking: boolean;
  /** The step that runs now, when the Runtime reported one. */
  readonly runningStep: Message | undefined;
  /** The operation is watched through the inspection endpoint (the Runtime accepted it). */
  readonly monitoring: boolean;
  /** The page re-reads an operation it resumed instead of sending a request. */
  readonly reading: boolean;
  /** The Create makes a new workspace (the generic line then says so). */
  readonly newWorkspace: boolean;
  /** The Create finished without committing its files (Git is disabled in the project). */
  readonly uncommitted?: boolean;
  /** Create with an agent: what became of the agent start, and the step it starts. */
  readonly firstStep?: { readonly title: string; readonly started: boolean } | undefined;
}

/**
 * The one status line of the page (also the only thing announced): what is going on now, or, for a
 * refusal that changed nothing, what was NOT created. Absent when there is nothing to add.
 */
export function createPageStatus(input: CreateStatusInput): Message | undefined {
  const { view, failure } = input;
  switch (view) {
    case 'completed':
      if (input.firstStep) {
        // Uncommitted files keep the page open: it does not say the Session is being opened.
        return input.firstStep.started
          ? message(
              input.uncommitted
                ? 'create.page.status.agentStartedUncommitted'
                : 'create.page.status.agentStarted',
              { step: input.firstStep.title },
            )
          : message('create.page.status.agentNotStarted');
      }

      return message(
        input.uncommitted
          ? 'create.page.status.completedUncommitted'
          : 'create.page.status.completed',
      );
    case 'refused':
      return failure && nothingCreatedKinds.has(failure.kind)
        ? message('create.page.notCreated')
        : undefined;
    case 'unknown':
      if (failure?.kind === 'recovery-required') {
        return failure.committed ? message('create.page.createdNotCommitted') : undefined;
      }

      // Why the result is not confirmed, in one line under the heading.
      return message(
        failure?.kind === 'uncertain' && failure.cause
          ? unconfirmedKeys[failure.cause]
          : 'create.page.status.unconfirmed.unknown',
      );
    case 'not-found':
      return undefined;
    case 'working':
      if (input.stillWorking) {
        return message('create.page.status.stillWorking');
      }

      if (input.runningStep) {
        return input.runningStep;
      }

      if (input.monitoring) {
        return message(
          input.newWorkspace ? 'create.page.status.workingNew' : 'create.page.status.working',
        );
      }

      return message(input.reading ? 'create.page.status.reading' : 'create.page.status.sending');
  }
}

export const goalPreviewLength = 160;

/** The goal as a short preview: whitespace collapsed, cut on a word edge with an ellipsis. */
export function shortenGoal(goal: string | undefined, max = goalPreviewLength): string | undefined {
  const flat = goal?.replace(/\s+/gu, ' ').trim();
  if (!flat) {
    return undefined;
  }

  if (flat.length <= max) {
    return flat;
  }

  const cut = flat.slice(0, max);
  const edge = cut.lastIndexOf(' ');

  return `${(edge > max / 2 ? cut.slice(0, edge) : cut).trimEnd()}…`;
}

/**
 * What the progress page states about this Create, in plain facts. Built from the retained request
 * and the facts the form saved with the draft (never from server text); a value that is not known
 * is absent so the page omits that row instead of guessing. Undefined when nothing is known (a
 * direct link to an operation this browser did not start).
 */
export interface CreateSettingsModel {
  /** The full specification name (the heading may shorten it). */
  readonly name?: string;
  readonly place: 'new' | 'existing' | 'main';
  readonly workspace?: FactWorkspace;
  readonly base?: string;
  readonly baseHead?: boolean;
  readonly branch?: string;
  readonly folder?: string;
  readonly mergeInto?: FactWorkspace;
  readonly slug?: string;
  readonly goal?: string;
  /** The chosen archetype's title (as the form showed it). */
  readonly archetype?: string;
  /** The files Create makes, in order. */
  readonly documents?: readonly string[];
  /** Git is enabled: the specification files are committed (the branch is `branch` or the workspace's). */
  readonly commit?: true;
  /** Create with an agent: the agent and model, and the first step it starts (as the form showed them). */
  readonly agent?: string;
  readonly firstStep?: string;
}

export function createSettingsModel(
  request: (Pick<CreateSpecRequest, 'target' | 'slug' | 'goal'> & { title?: string }) | undefined,
  draftGoal: string | undefined,
  facts: CreateSettingsFacts | undefined,
  draftTitle?: string,
  archetype?: { title?: string; documents?: readonly string[] },
  agent?: { label?: string; firstStepTitle?: string },
): CreateSettingsModel | undefined {
  if (!request && !facts) {
    return undefined;
  }

  const target = request?.target;
  const place =
    facts?.place ??
    (target?.kind === 'new-worktree' ? 'new' : target?.kind === 'existing' ? 'existing' : 'main');
  const goal = shortenGoal(request?.goal ?? draftGoal);
  const name = (request?.title ?? draftTitle)?.trim();
  const slug = facts?.slug ?? request?.slug;
  const branch = facts?.branch ?? (target?.kind === 'new-worktree' ? target.branch : undefined);

  return {
    ...(name ? { name } : {}),
    ...(archetype?.title ? { archetype: archetype.title } : {}),
    ...(archetype?.documents?.length ? { documents: archetype.documents } : {}),
    place,
    ...(facts?.workspace ? { workspace: facts.workspace } : {}),
    ...(place === 'new' && facts?.base ? { base: facts.base } : {}),
    ...(place === 'new' && facts?.baseHead ? { baseHead: true } : {}),
    ...(place === 'new' && branch ? { branch } : {}),
    ...(place === 'new' && facts?.folder ? { folder: facts.folder } : {}),
    ...(place === 'new' && facts?.mergeInto ? { mergeInto: facts.mergeInto } : {}),
    ...(slug ? { slug } : {}),
    ...(goal ? { goal } : {}),
    ...(facts?.commit ? { commit: true as const } : {}),
    ...(agent?.label ? { agent: agent.label } : {}),
    ...(agent?.firstStepTitle ? { firstStep: agent.firstStepTitle } : {}),
  };
}
