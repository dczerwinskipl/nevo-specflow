import type {
  AgentAttemptView,
  AgentOption,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { gitOperationOf, type UnavailableAgent } from './agentOption';
import { workflowRefusalOf } from '../refusal';

/**
 * Where an agent's attempt stands in the Now block, from the projection's `agentAttempt` alone (the
 * Runtime's facts, never a guess from the position):
 *
 * - `working`, `stopping`, `unknown`, `session-missing`: the agent's Turn is running, was asked to
 *   stop, may still run, or never got its Session (Continue then reads "Retry start");
 * - `unrecorded`: this Project has no record of the attempt; the owner takes it over;
 * - `stopped`: the Turn ended; the owner decides (Continue). `proposal` is what the agent proposed:
 *   `refused` when the Engine did not accept it, `pending` while it is being applied.
 */
export type AgentAttemptStage =
  | { readonly stage: 'working' }
  | { readonly stage: 'stopping' }
  | { readonly stage: 'unknown' }
  | { readonly stage: 'session-missing' }
  | { readonly stage: 'unrecorded' }
  | {
      readonly stage: 'stopped';
      readonly proposal?: NonNullable<AgentAttemptView['proposal']>;
    };

export function agentStageOf(view: AgentAttemptView): AgentAttemptStage {
  switch (view.turn.state) {
    case 'working':
      return { stage: 'working' };
    case 'stopping':
      return { stage: 'stopping' };
    case 'unknown':
      return { stage: 'unknown' };
    case 'session-missing':
      return { stage: 'session-missing' };
    case 'unrecorded':
      return { stage: 'unrecorded' };
    case 'ended':
      return view.proposal ? { stage: 'stopped', proposal: view.proposal } : { stage: 'stopped' };
  }
}

/**
 * The agent is not ready only because the Runtime has not finished checking its provider yet (it
 * just started): it passes by itself within seconds, so the page reads again on its own.
 */
export function providerChecking(option: AgentOption | undefined): boolean {
  return (
    option?.kind === 'unavailable' &&
    option.reason === 'provider-not-ready' &&
    option.checking === true
  );
}

/** Why Continue is refused now, when it is: the option's unavailable form. */
export function continueRefusal(view: AgentAttemptView): UnavailableAgent | undefined {
  return view.continue.kind === 'unavailable' ? view.continue : undefined;
}

/**
 * Why a Continue the start refused was refused, when the answer names the agent's reason: the
 * projection does not read the checkout (its baseline), the start does.
 */
export function answeredContinueRefusal(error: unknown): UnavailableAgent | undefined {
  const answered = error ? workflowRefusalOf(error).agent : undefined;

  return answered?.kind === 'unavailable' ? answered : undefined;
}

/**
 * Why Continue is refused, as the Now block and the agent's Session show it: the projection's
 * reason, else the one a refused Continue, or a message that would have continued the attempt
 * (`messageRefusal`), was answered with. A shown refusal disables Continue. An unfinished Git
 * operation is never one of them: it holds every start alike and is said by its own line.
 */
export function shownContinueRefusal(
  view: AgentAttemptView,
  continueError: unknown,
  messageRefusal?: UnavailableAgent,
): { readonly shown?: UnavailableAgent; readonly answered?: UnavailableAgent } {
  const answered = answeredContinueRefusal(continueError);
  const shown = [continueRefusal(view), answered, messageRefusal].find(
    (refusal) => refusal !== undefined && gitOperationOf(refusal) === undefined,
  );

  return { ...(shown ? { shown } : {}), ...(answered ? { answered } : {}) };
}

/**
 * Check again after a refused Continue: the subject is read again, then the refusal a Continue
 * answered with is dropped (as after the provider check passes): what still refuses is said again by
 * the new read, or by the next Continue, which verifies it anew.
 */
export async function checkContinueAgain(commands: {
  readonly refresh: () => Promise<unknown>;
  readonly continueAttempt: { readonly reset: () => void };
}) {
  await commands.refresh();
  commands.continueAttempt.reset();
}

/**
 * The change of its Task the agent waits for the owner to allow, also once its Turn ended. Not while
 * its result is being applied, which ends the attempt, nor while the state of its Turn has to be
 * settled first.
 */
export function openTaskChangeOf(view: AgentAttemptView): AgentAttemptView['taskChange'] {
  const { state } = view.turn;

  return view.proposal?.state !== 'pending' && (state === 'working' || state === 'ended')
    ? view.taskChange
    : undefined;
}

/**
 * The active agent attempt the owner can continue, as the Now block offers it: its agent stopped
 * (Continue) or its Turn never got its Session (Retry start). Nothing while the agent works, is
 * stopping or may still run, or while a Return waits for it. Continue may still be refused
 * (`continueRefusal`) or wait for a proposal being applied (`stage.proposal`). Nothing while the agent
 * asks to change its Task: the answer continues it.
 */
export interface ContinuableAttempt {
  readonly view: AgentAttemptView;
  readonly stage: Extract<AgentAttemptStage, { readonly stage: 'stopped' | 'session-missing' }>;
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
}

export function continuableAttemptOf(
  projection: Pick<WorkflowActionProjection, 'position' | 'agentAttempt'>,
): ContinuableAttempt | undefined {
  const { position, agentAttempt: view } = projection;
  if (!view || position.kind !== 'active' || view.returnRequest?.state === 'requested') {
    return undefined;
  }

  if (openTaskChangeOf(view)) {
    return undefined;
  }

  const stage = agentStageOf(view);

  return stage.stage === 'stopped' || stage.stage === 'session-missing'
    ? {
        view,
        stage,
        step: { id: position.step.id, title: position.step.title },
        attempt: position.attempt.number,
      }
    : undefined;
}

/**
 * The agent ended its Turn without proposing a result and nothing went wrong: the step waits for the
 * owner's answer, given as a message in its Session. The Session's record alone says so (`no-result`),
 * never the text of the agent's last message. Not while the agent has not got what the owner already
 * wrote (Continue passes it on), while Continue is refused (`refused`, as shown:
 * `shownContinueRefusal`), nor after a return the workflow refused: those say what to do themselves.
 */
export function waitsForAnswer(
  { view, stage }: { readonly view: AgentAttemptView; readonly stage: AgentAttemptStage },
  refused: UnavailableAgent | undefined,
): boolean {
  return (
    stage.stage === 'stopped' &&
    stage.proposal === undefined &&
    view.turn.end?.cause === 'no-result' &&
    view.ownerMessageWaits !== true &&
    view.returnRequest === undefined &&
    refused === undefined
  );
}

/**
 * The refusals the Now block explains itself, with the paths or the Session they are about; every
 * other reason is the shared blocker alert (`AgentBlocker`).
 */
export function ownRefusal(
  option: AgentOption | undefined,
): 'baseline-changed' | 'session-gone' | undefined {
  if (option?.kind !== 'unavailable') {
    return undefined;
  }

  return option.reason === 'baseline-changed'
    ? 'baseline-changed'
    : option.reason === 'session-unavailable'
      ? 'session-gone'
      : undefined;
}

/** Whether an agent, this subject's or another one's, has the checkout now, or may still have it. */
export function isCheckoutInUse({
  agentAttempt,
  checkoutHold,
}: Pick<WorkflowActionProjection, 'agentAttempt' | 'checkoutHold'>): boolean {
  const turn = agentAttempt?.turn.state;

  return (
    checkoutHold !== undefined || turn === 'working' || turn === 'stopping' || turn === 'unknown'
  );
}

/**
 * Whether the Now block must keep reading the projection by itself: the agent's Turn works, is
 * stopping or may still run, a return waits for it, its proposal is being applied, Continue waits
 * for the Runtime to finish checking the provider (just after a restart), or the commit of its
 * result is still running while the result waits for the owner's Confirm. Every other state
 * changes only when the owner acts.
 */
export function needsPolling(projection: {
  readonly agentAttempt?: AgentAttemptView | undefined;
  readonly actions?: Pick<WorkflowActionProjection['actions'], 'confirm' | 'withdrawAnswer'>;
  readonly checkoutHold?: unknown;
}): boolean {
  // Another subject's agent holds the project: the hold ends by itself, so the block keeps reading.
  // The commit of a result that waits for Confirm runs by itself too, and a saved answer is applied.
  if (
    projection.checkoutHold !== undefined ||
    projection.actions?.withdrawAnswer !== undefined ||
    projection.actions?.confirm?.unavailable?.reason === 'attempt-commit-pending'
  ) {
    return true;
  }

  const view = projection.agentAttempt;
  if (!view) {
    return false;
  }

  return (
    view.turn.state === 'working' ||
    view.turn.state === 'stopping' ||
    view.turn.state === 'unknown' ||
    // Continue waits only for the Runtime's first check of the provider: it passes by itself.
    providerChecking(continueRefusal(view)) ||
    view.returnRequest?.state === 'requested' ||
    view.proposal?.state === 'pending'
  );
}
