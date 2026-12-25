import {
  findStep,
  historyOf,
  isReturnRecord,
  type AttemptOutcome,
  type TerminalOutcome,
} from '@nevo/workflow';

import type { TransitionVerdict } from '@nevo/specflow-contracts/documents';
import { transitionVerdict } from '../../definitions/finish-result';
import { runReadRequest } from '../../../project/request-verification-memo';
import {
  loadSubject,
  loadTask,
  type WorkflowDependencies,
} from '../../operations/loaded-execution';
import type { WorkflowDefinition, WorkflowTransition } from '../../definitions/model';
import {
  agentAttemptBindingOf,
  type AgentAttemptConfiguration,
  type AgentConfigurationChange,
  type AttemptRecord,
  type WorkflowActor,
  type WorkflowSubject,
} from '../../state/model';
import {
  readAgentAttemptHistory,
  type AgentAttemptHistory,
  type AgentHistorySources,
} from './attempt';

/** One record of a run's history, newest first in {@link WorkflowHistory}. */
export type WorkflowHistoryItem =
  | {
      readonly kind: 'attempt';
      readonly sequence: number;
      readonly step: string;
      readonly stepTitle: string;
      readonly attempt: number;
      readonly startedAt: string;
      /** Absent while the attempt is active. */
      readonly endedAt?: string;
      /** Who worked on it; absent for a wait step. */
      readonly actor?: WorkflowActor;
      /** The model the agent's provider said it ran on (`AgentAttemptBinding.reportedModel`). */
      readonly reportedModel?: string;
      readonly outcome?: AttemptOutcome;
      /** The label the workflow gives the transition the attempt took ("Breakdown approved"). */
      readonly transitionLabel?: string;
      /** What that transition says about the work the step judged; absent when nothing. */
      readonly transitionVerdict?: TransitionVerdict;
      /**
       * Where the transition the attempt took handed the work: the step it went to, or the end of the
       * workflow. Only for a performed transition (one held for confirmation counts once confirmed),
       * from the definition the run is pinned to.
       */
      readonly transitionTarget?: WorkflowHistoryTransitionTarget;
      /** The owner's decision on a result held for confirmation: who decided it, when, and why. */
      readonly confirmation?: WorkflowHistoryConfirmation;
      /** An agent attempt's own history: its step events and the work it left. */
      readonly agent?: AgentAttemptHistory;
      /**
       * What an agent attempt worked with, as its start recorded it ({@link AgentAttemptConfiguration}),
       * with the text of its profile and its effort; only when asked for.
       */
      readonly configuration?: WorkflowHistoryConfiguration;
    }
  /** An owner return while no attempt was active. */
  | {
      readonly kind: 'return';
      readonly sequence: number;
      readonly at: string;
      readonly to: string;
      readonly feedback?: string;
    };

/** `text`: absent when it was left out on purpose (`textLeftOut`) or the run no longer holds its file. */
type ProfileWithText = NonNullable<AgentAttemptConfiguration['profile']> & {
  readonly text?: string;
};

export interface WorkflowHistoryConfiguration extends AgentAttemptConfiguration {
  readonly profile?: ProfileWithText;
  readonly effort?: string;
  /** What later Turns of the attempt were started with instead, oldest first. */
  readonly changes?: readonly (AgentConfigurationChange & { readonly profile?: ProfileWithText })[];
}

/** The target of a performed transition, as {@link WorkflowHistoryItem} names it. */
export type WorkflowHistoryTransitionTarget =
  | { readonly kind: 'step'; readonly step: string; readonly stepTitle: string }
  | { readonly kind: 'terminal'; readonly outcome: TerminalOutcome };

/**
 * The transition a work-step attempt that ended with one took, in `definition` (the one its run is
 * pinned to); `undefined` for any other attempt, or when the definition no longer declares it.
 */
export function takenTransitionOf(
  definition: WorkflowDefinition,
  record: AttemptRecord,
): WorkflowTransition | undefined {
  const step = findStep(definition, record.step);
  const outcome = record.outcome;

  return step?.kind === 'work' && outcome?.kind === 'transition'
    ? step.transitions.find((transition) => transition.id === outcome.transition)
    : undefined;
}

/** Where `transition` hands the work: its step (with the step's title in `definition`) or the end. */
export function transitionTargetOf(
  definition: WorkflowDefinition,
  transition: WorkflowTransition,
): WorkflowHistoryTransitionTarget {
  const { target } = transition;

  return target.kind === 'step'
    ? {
        kind: 'step',
        step: target.step,
        stepTitle: findStep(definition, target.step)?.title ?? target.step,
      }
    : { kind: 'terminal', outcome: target.outcome };
}

/** A decided confirmation of an attempt's result, as the run records it (a pending one is not). */
export interface WorkflowHistoryConfirmation {
  readonly state: 'confirmed' | 'rejected';
  readonly at: string;
  readonly actor: WorkflowActor;
  /** The feedback of a Reject. */
  readonly feedback?: string;
}

export interface WorkflowHistory {
  readonly subject: WorkflowSubject;
  /** Newest first; empty before the subject's run started. */
  readonly items: readonly WorkflowHistoryItem[];
  /** Older records were left out ({@link WORKFLOW_HISTORY_LIMIT}). */
  readonly truncated?: true;
  /**
   * The steps with a finished attempt among the records left out, in the order they first ran, so a
   * reader can tell such a step from one that never ran. Absent when nothing was left out.
   */
  readonly finishedEarlier?: readonly string[];
}

/** The newest records a history read returns; the agent detail is read for those only. */
export const WORKFLOW_HISTORY_LIMIT = 200;

/**
 * The Workflow history of a subject: every attempt and return of its run, newest first, an agent
 * attempt with its step events and the work it left (`agent`, when `agent` sources are given; the
 * demo Runtime has none). Read-only and lock-free; bounded by the run record. An Engine read request:
 * its reads verify the Project Home and checkouts from on-disk evidence and spawn no Git process.
 */
export function readWorkflowHistory(
  workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  subject: WorkflowSubject,
  agent?: AgentHistorySources,
  options: WorkflowHistoryOptions = {},
): Promise<WorkflowHistory> {
  return runReadRequest(() => historyOfSubject(workflow, subject, agent, options));
}

export interface WorkflowHistoryOptions {
  /** Read what each agent attempt worked with: profile texts, so not part of the frequent read. */
  readonly configuration?: boolean;
}

/** The recorded configurations of `attempts` by sequence, each profile text read once. */
async function configurationsOf(
  store: WorkflowDependencies['store'],
  subject: WorkflowSubject,
  attempts: readonly AttemptRecord[],
): Promise<ReadonlyMap<number, WorkflowHistoryConfiguration>> {
  const texts = new Map<string, string | undefined>();
  const found = new Map<number, WorkflowHistoryConfiguration>();
  const withText = async <T extends Pick<AgentAttemptConfiguration, 'profile'>>(settings: T) => {
    const { profile } = settings;
    if (!profile || profile.textLeftOut) {
      return settings;
    }

    if (!texts.has(profile.sha256)) {
      const run = subject.kind === 'task' ? { taskId: subject.taskId } : {};
      texts.set(profile.sha256, await store.readRunProfile(subject.specId, run, profile.sha256));
    }

    const text = texts.get(profile.sha256);

    return { ...settings, profile: { ...profile, ...(text !== undefined ? { text } : {}) } };
  };

  for (const record of attempts) {
    const binding = agentAttemptBindingOf(record);
    const { configuration, configurationChanges } = binding ?? {};
    if (!configuration && !configurationChanges) {
      continue;
    }

    const changes = [];
    for (const change of configurationChanges ?? []) {
      changes.push(await withText(change));
    }

    const effort = binding?.launch?.effort;
    found.set(record.sequence, {
      ...(await withText(configuration ?? {})),
      ...(effort !== undefined ? { effort } : {}),
      ...(changes.length > 0 ? { changes } : {}),
    });
  }

  return found;
}

async function historyOfSubject(
  workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  subject: WorkflowSubject,
  agent: AgentHistorySources | undefined,
  options: WorkflowHistoryOptions,
): Promise<WorkflowHistory> {
  const snapshot = await workflow.store.read(subject.specId);
  const started =
    subject.kind === 'specification'
      ? snapshot.specification !== undefined
      : loadTask(workflow.catalogue, snapshot, subject.taskId).run !== undefined;
  if (!started) {
    return { subject, items: [] };
  }

  const { run, definition } = loadSubject(workflow.catalogue, snapshot, subject);
  const history = historyOf(run);
  const shown = history.slice(-WORKFLOW_HISTORY_LIMIT).reverse();
  const omitted = history.slice(0, -WORKFLOW_HISTORY_LIMIT);
  const attempts = shown.flatMap((record) => (isReturnRecord(record) ? [] : [record]));
  const configurations = options.configuration
    ? await configurationsOf(workflow.store, subject, attempts)
    : undefined;
  const details = agent
    ? await readAgentAttemptHistory(agent, {
        subject,
        attempts,
        history,
        manifests: snapshot.manifests.map((entry) => entry.value),
      })
    : new Map<string, AgentAttemptHistory>();
  const items = shown.map((record): WorkflowHistoryItem => {
    if (isReturnRecord(record)) {
      return {
        kind: 'return',
        sequence: record.sequence,
        at: record.at,
        to: record.to,
        ...(record.feedback !== undefined ? { feedback: record.feedback } : {}),
      };
    }

    const detail = details.get(`${record.step}#${String(record.attempt)}`);
    const configuration = configurations?.get(record.sequence);
    const reportedModel = agentAttemptBindingOf(record)?.reportedModel;
    const step = findStep(definition, record.step);
    const decided = record.confirmation;
    const confirmation: WorkflowHistoryConfirmation | undefined =
      decided?.state === 'confirmed'
        ? { state: 'confirmed', at: decided.at, actor: decided.actor }
        : decided?.state === 'rejected'
          ? { state: 'rejected', at: decided.at, actor: decided.actor, feedback: decided.feedback }
          : undefined;
    const taken = takenTransitionOf(definition, record);
    const label = taken?.label;
    const verdict = step && taken ? transitionVerdict(step, taken) : undefined;
    // Performed: the run moved by it (a result held for confirmation only once confirmed). The
    // definition is the one the run is pinned to (`loadSubject` refuses a changed one).
    const performed =
      taken !== undefined && (decided === undefined || decided.state === 'confirmed');
    const target = performed ? transitionTargetOf(definition, taken) : undefined;

    return {
      kind: 'attempt',
      sequence: record.sequence,
      step: record.step,
      stepTitle: step?.title ?? record.step,
      attempt: record.attempt,
      startedAt: record.startedAt,
      ...(record.endedAt !== undefined ? { endedAt: record.endedAt } : {}),
      ...(record.actor !== undefined ? { actor: record.actor } : {}),
      ...(reportedModel !== undefined ? { reportedModel } : {}),
      ...(record.outcome !== undefined ? { outcome: record.outcome } : {}),
      ...(label !== undefined ? { transitionLabel: label } : {}),
      ...(verdict !== undefined ? { transitionVerdict: verdict } : {}),
      ...(target ? { transitionTarget: target } : {}),
      ...(confirmation ? { confirmation } : {}),
      ...(detail ? { agent: detail } : {}),
      ...(configuration ? { configuration } : {}),
    };
  });

  if (omitted.length === 0) {
    return { subject, items };
  }

  const finishedEarlier = new Set(
    omitted.flatMap((record) =>
      !isReturnRecord(record) && (record.endedAt !== undefined || record.outcome !== undefined)
        ? [record.step]
        : [],
    ),
  );

  return { subject, items, truncated: true, finishedEarlier: [...finishedEarlier] };
}
