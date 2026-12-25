import { isDeepStrictEqual } from 'node:util';

import { activeAttempt, findStep } from '@nevo/workflow';

import { sessionPolicyOf, type WorkStep } from '../definitions/model';
import { WorkflowError } from '../errors';
import type { AgentStepContext } from '../operations/agent-step-context';
import { isoNow, loadSubject, ofSubject } from '../operations/loaded-execution';
import { changeFor, profilesOf } from '../operations/start';
import {
  agentAttemptBindingOf,
  type AgentAttemptBinding,
  type AgentAttemptConfiguration,
  type AgentConfigurationChange,
  type WorkflowSubject,
} from '../state/model';
import { runProfileOf, type RunProfile } from '../state/run-profile';
import type { AgentContextSource } from './context/gather';
import type { AgentAttemptDependencies } from './dependencies';

/**
 * What the agent attempts of a run worked with, as the run records it (ADR 0041): the configuration
 * their first Turn was started with, and a dated entry for each later Turn started with another one.
 */

/** What the Runtime starts a Turn with, recorded with what the Engine briefs it with. */
export type AppliedTurnSettings = Pick<AgentAttemptConfiguration, 'permissions' | 'workMode'>;

export interface TurnConfiguration {
  readonly configuration: AgentAttemptConfiguration;
  /** The text of the profile `configuration` names; absent when it is left out. */
  readonly profile?: RunProfile;
}

/**
 * The configuration of a Turn of `step`, from the values it is started with: the archetype and the
 * profile its brief is rendered from, and what the Runtime applies. The profile text is the file whose
 * digest the brief names; one that changed in between refuses the Turn, so the record never says
 * something else than the agent was told.
 *
 * The texts of the profile and of the archetype's instructions go into the record, which is committed
 * with the run, only when they are committed already: when the text given to the agent is the one in
 * the `HEAD` it belongs to, the Specification's checkout for the profile, the Project Home for the
 * instructions. Otherwise the record has their digest and says that the text was left out. A Git that
 * cannot tell is "not confirmed", never a refusal. Writes nothing.
 */
export async function configurationOf(
  catalogue: AgentAttemptDependencies['workflow']['catalogue'],
  source: AgentContextSource,
  subject: WorkflowSubject,
  step: WorkStep,
  briefed: AgentStepContext['profile'],
  applied: AppliedTurnSettings | undefined,
): Promise<TurnConfiguration> {
  const archetype = catalogue.archetype(step.annotations.archetype ?? '');
  const text =
    briefed && (await source.singleFileText(subject.specId, briefed.path, briefed.sha256));
  if (briefed && text === undefined) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CONFLICT',
      `The agent profile ${briefed.path} changed while the step was starting. Start it again.`,
    );
  }

  const instructions = archetype?.instructions;
  const [profile, role] = await Promise.all([
    briefed && text !== undefined
      ? recordedText(text, source.committedText(subject.specId, briefed.path))
      : undefined,
    archetype && instructions !== undefined
      ? recordedText(instructions, source.committedInstructions(archetype.id))
      : undefined,
  ]);

  return {
    configuration: {
      ...(archetype
        ? {
            archetype: { id: archetype.id, title: archetype.title },
            ...(role
              ? {
                  instructions: role.committed
                    ? role.text
                    : { sha256: role.text.sha256, textLeftOut: true },
                }
              : {}),
            sessionPolicy: sessionPolicyOf(archetype),
          }
        : {}),
      ...(briefed && profile
        ? {
            profile: {
              path: briefed.path,
              sha256: profile.text.sha256,
              ...(profile.committed ? {} : { textLeftOut: true }),
            },
          }
        : {}),
      ...applied,
    },
    ...(profile?.committed ? { profile: profile.text } : {}),
  };
}

/**
 * `given` with its digest, and whether it is the `committed` text. Both are compared with LF line ends,
 * the form that is stored, so a checkout with CRLF is still the committed text and nothing else than a
 * committed text is ever stored.
 */
async function recordedText(given: string, committed: Promise<string | undefined>) {
  const text = runProfileOf(given);
  const head = await committed;

  return { text, committed: head !== undefined && runProfileOf(head).sha256 === text.sha256 };
}

/**
 * Whether `last` says already what `next` does. The same text counts as said although this Turn could
 * not confirm it; a text left out before and confirmed now is recorded with this Turn, and the earlier
 * record stays without it.
 */
function said(
  key: keyof AgentAttemptConfiguration,
  last: AgentAttemptConfiguration,
  next: AgentAttemptConfiguration,
): boolean {
  if (key === 'instructions') {
    return (
      isDeepStrictEqual(last.instructions, next.instructions) ||
      (next.instructions?.textLeftOut === true &&
        last.instructions?.sha256 === next.instructions.sha256)
    );
  }

  if (key === 'profile') {
    return (
      isDeepStrictEqual(last.profile, next.profile) ||
      (next.profile?.textLeftOut === true &&
        last.profile?.path === next.profile.path &&
        last.profile.sha256 === next.profile.sha256)
    );
  }

  return isDeepStrictEqual(last[key], next[key]);
}

/** What a Turn has of the agent's role; it can be without each of them. */
const OF_ROLE = ['archetype', 'instructions', 'profile', 'sessionPolicy'] as const;
const APPLIED = ['permissions', 'workMode'] as const;

/** What `next` is started with that the attempt's record does not say; `undefined` when nothing. */
function changeOf(
  binding: AgentAttemptBinding,
  next: AgentAttemptConfiguration,
): Omit<AgentConfigurationChange, 'at'> | undefined {
  let last: AgentAttemptConfiguration = binding.configuration ?? {};
  for (const { at: _at, removed = [], ...changed } of binding.configurationChanges ?? []) {
    last = { ...last, ...changed };
    for (const key of removed) {
      const { [key]: _removed, ...rest } = last;
      last = rest;
    }
  }

  const differs = (key: keyof AgentAttemptConfiguration) =>
    next[key] !== undefined && !said(key, last, next);
  const changed = [...OF_ROLE, ...APPLIED].filter(differs);
  const removed = OF_ROLE.filter((key) => last[key] !== undefined && next[key] === undefined);

  return changed.length + removed.length === 0
    ? undefined
    : {
        ...Object.fromEntries(changed.map((key) => [key, next[key]])),
        ...(removed.length > 0 ? { removed } : {}),
      };
}

/**
 * Records in the active attempt what the Turn `invocationId` is started with, when that differs from
 * the attempt's record; writes nothing otherwise. For a Turn that is bound already, in the `serialize`
 * section and before its dispatch: a dispatch that is cut off and retried compares again.
 */
export async function recordTurnConfiguration(
  dependencies: AgentAttemptDependencies,
  turn: { readonly subject: WorkflowSubject; readonly invocationId: string },
  { configuration, profile }: TurnConfiguration,
): Promise<void> {
  const { workflow } = dependencies;
  const { subject } = turn;
  const snapshot = await workflow.store.read(subject.specId);
  const loaded = loadSubject(workflow.catalogue, snapshot, subject);
  const active = activeAttempt(loaded.run);
  const binding = agentAttemptBindingOf(active);
  const change = binding && changeOf(binding, configuration);
  if (!active || !change) {
    return;
  }

  const hostData: AgentAttemptBinding = {
    ...binding,
    configurationChanges: [
      ...(binding.configurationChanges ?? []),
      { at: isoNow(workflow), ...change },
    ],
  };
  const run = {
    ...loaded.run,
    attempts: loaded.run.attempts.map((record) =>
      record === active ? { ...record, hostData } : record,
    ),
  };
  // Attributed to the Turn, so the commit of the attempt takes it.
  await dependencies.attributedStore(turn.invocationId).apply(subject.specId, {
    ...changeFor(snapshot, loaded, run, loaded.revision),
    ...profilesOf(subject, change.profile && profile ? { profile } : undefined),
    summary: configurationSummary(active.step, subject, active.attempt),
  });
}

/** The words of the change {@link recordTurnConfiguration} makes; see `startSummary`. */
export const configurationSummary = (
  step: string,
  subject: WorkflowSubject,
  attempt: number,
): string =>
  `record what the agent works with in step ${step}${ofSubject(subject)} (attempt ${String(attempt)})`;

/**
 * The work step of the agent attempt `attemptId`; refused (`WORKFLOW_ATTEMPT_MISMATCH`) unless it is
 * the subject's active attempt, whose step the agent would be briefed with.
 */
export async function workStepOf(
  { workflow }: AgentAttemptDependencies,
  { subject, attemptId }: { readonly subject: WorkflowSubject; readonly attemptId: string },
): Promise<WorkStep> {
  const { run, definition } = loadSubject(
    workflow.catalogue,
    await workflow.store.read(subject.specId),
    subject,
  );
  const active = activeAttempt(run);
  const step = findStep(definition, active?.step ?? '');
  if (agentAttemptBindingOf(active)?.attemptId !== attemptId || step?.kind !== 'work') {
    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      'The agent attempt of this Turn is not the active one any more, so its agent is not briefed again.',
    );
  }

  return step;
}
