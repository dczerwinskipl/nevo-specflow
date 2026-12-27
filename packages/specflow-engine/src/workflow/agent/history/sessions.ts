import { findStep } from '@nevo/workflow';

import { runReadRequest } from '../../../project/request-verification-memo';
import type { WorkflowDependencies } from '../../operations/loaded-execution';
import { definitionOfRun } from '../../state/pinned-definition';
import {
  agentAttemptBindingOf,
  type AgentAttemptBinding,
  type WorkflowRun,
  type WorkflowSubject,
} from '../../state/model';
import { openTaskChangeOf, type AgentAttemptJournal } from '../journal/model';

/**
 * The agent attempt a Session was made for: the first attempt of the Specification's runs whose
 * agent actor names the Session (a reused Session also works on later attempts; it was made for
 * the first), with the step's title in the run's workflow (its id when no definition names it) and the Task's title for a Task subject.
 */
export interface AgentSessionOrigin {
  readonly subject: WorkflowSubject;
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  readonly task?: { readonly id: string; readonly title: string };
  /** The latest agent attempt that worked in the Session (its `attemptId`), when recorded. */
  readonly latestAttemptId?: string;
  /** The archetype of the latest agent attempt that worked in the Session, when it had one. */
  readonly latestArchetype?: string;
}

/**
 * An agent step attempt that worked in a Session, as its run record names it (the agent actor's
 * Session): its subject, step, number and binding, in the order the runs hold them.
 */
interface SessionAttemptRecord {
  readonly sessionId: string;
  readonly archetype?: string;
  readonly subject: WorkflowSubject;
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  readonly task?: { readonly id: string; readonly title: string };
  readonly startedAt: string;
  readonly ended: boolean;
  readonly binding?: AgentAttemptBinding;
}

/** Every agent attempt of a Specification's runs whose actor names a Session. */
async function sessionAttemptRecords(
  workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  specId: string,
): Promise<SessionAttemptRecord[]> {
  const snapshot = await workflow.store.read(specId);
  const records: SessionAttemptRecord[] = [];
  const visit = (
    run: WorkflowRun,
    subject: WorkflowSubject,
    task?: { readonly id: string; readonly title: string },
  ) => {
    // Only a title is read: for an old run without its definition the loaded one still names the step.
    const definition =
      definitionOfRun(workflow.catalogue, run) ?? workflow.catalogue.workflow(run.workflow.id);
    for (const record of run.attempts) {
      const actor = record.actor;
      const { sessionId, archetype } = actor?.class === 'agent' ? actor.details : {};
      if (sessionId === undefined) {
        continue;
      }

      const binding = agentAttemptBindingOf(record);
      records.push({
        sessionId,
        ...(archetype !== undefined ? { archetype } : {}),
        subject,
        step: {
          id: record.step,
          title: (definition && findStep(definition, record.step)?.title) ?? record.step,
        },
        attempt: record.attempt,
        ...(task ? { task } : {}),
        startedAt: record.startedAt,
        ended: record.endedAt !== undefined,
        ...(binding ? { binding } : {}),
      });
    }
  };

  if (snapshot.specification) {
    visit(snapshot.specification.value.run, { kind: 'specification', specId });
  }

  for (const entry of snapshot.runs) {
    const { taskId, run } = entry.value;
    const title =
      snapshot.manifests.find((manifest) => manifest.value.id === taskId)?.value.title ?? taskId;
    visit(run, { kind: 'task', specId, taskId }, { id: taskId, title });
  }

  return records;
}

/**
 * The agent attempt each agent Session of a Specification was made for, by Session id, read from
 * the committed run records (each attempt records its agent actor and so its Session): a client
 * names an agent step Session "<step> · attempt n" whatever title it was created with. Read-only
 * and lock-free.
 */
export function readAgentSessionOrigins(
  workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  specId: string,
): Promise<ReadonlyMap<string, AgentSessionOrigin>> {
  return runReadRequest(async () => {
    const found = new Map<string, SessionAttemptRecord>();
    const latest = new Map<string, { readonly attemptId: string; readonly startedAt: string }>();
    const worked = new Map<string, SessionAttemptRecord>();
    for (const record of await sessionAttemptRecords(workflow, specId)) {
      const { sessionId, binding } = record;
      const newest = latest.get(sessionId);
      if (binding && (!newest || newest.startedAt <= record.startedAt)) {
        latest.set(sessionId, { attemptId: binding.attemptId, startedAt: record.startedAt });
      }

      const last = worked.get(sessionId);
      if (last === undefined || last.startedAt <= record.startedAt) {
        worked.set(sessionId, record);
      }

      const known = found.get(sessionId);
      if (known === undefined || known.startedAt > record.startedAt) {
        found.set(sessionId, record);
      }
    }

    return new Map(
      [...found].map(([sessionId, { subject, step, attempt, task }]) => {
        const attemptId = latest.get(sessionId)?.attemptId;
        const archetype = worked.get(sessionId)?.archetype;
        const origin: AgentSessionOrigin = {
          subject,
          step,
          attempt,
          ...(task ? { task } : {}),
          ...(attemptId ? { latestAttemptId: attemptId } : {}),
          ...(archetype !== undefined ? { latestArchetype: archetype } : {}),
        };

        return [sessionId, origin];
      }),
    );
  });
}

/**
 * The Sessions of a Specification whose agent waits for the owner's answer to the change of its Task
 * (ADR 0026 D24), each with when it asked. Reads the journals of the open attempts alone.
 */
export function readAgentTaskChangeWaits(
  workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  journals: { read(attemptId: string): Promise<AgentAttemptJournal | undefined> },
  specId: string,
): Promise<ReadonlyMap<string, string>> {
  return runReadRequest(async () => {
    const waits = new Map<string, string>();
    for (const { binding, subject, sessionId, ended } of await sessionAttemptRecords(
      workflow,
      specId,
    )) {
      if (ended || !binding || subject.kind !== 'task') {
        continue;
      }

      const journal = await journals.read(binding.attemptId).catch(() => undefined);
      const open = journal && openTaskChangeOf(journal);
      if (open) {
        waits.set(sessionId, open.proposedAt);
      }
    }

    return waits;
  });
}

/** An agent step attempt that worked in a Session, with the Turn that finished it. */
export interface AgentSessionAttempt {
  readonly attemptId: string;
  readonly subject: WorkflowSubject;
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  readonly task?: { readonly id: string; readonly title: string };
  /**
   * The Turn that finished the attempt: the last Turn its journal bound (a Continue binds a new
   * one, so it is never an earlier Turn of the attempt). Absent while the attempt is open, and when
   * its journal cannot be read.
   */
  readonly finishedTurnId?: string;
}

/**
 * Every agent step attempt that worked in the Session `sessionId` of a Specification, oldest
 * first, each with the Turn that finished it: derived on each read from the committed run records
 * and the attempts' journals, never stored. A Session reused by later attempts (of the same step,
 * or of the next steps) holds them all; with `limit`, only the latest `limit` of them (their
 * journals alone are read). Read-only and lock-free.
 */
export function readAgentSessionAttempts(
  workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  journals: { read(attemptId: string): Promise<AgentAttemptJournal | undefined> },
  specId: string,
  sessionId: string,
  limit?: number,
): Promise<readonly AgentSessionAttempt[]> {
  return runReadRequest(async () => {
    const records = (await sessionAttemptRecords(workflow, specId))
      .filter((record) => record.sessionId === sessionId && record.binding !== undefined)
      .sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0));
    const attempts: AgentSessionAttempt[] = [];
    for (const { binding, subject, step, attempt, task, ended } of limit === undefined
      ? records
      : records.slice(-limit)) {
      const attemptId = binding!.attemptId;
      const journal = ended ? await journals.read(attemptId).catch(() => undefined) : undefined;
      // The journal is the attempt's own: never a Turn of another attempt.
      const finishedTurnId =
        journal?.operationId === attemptId ? journal.turns.at(-1)?.turnId : undefined;
      attempts.push({
        attemptId,
        subject,
        step,
        attempt,
        ...(task ? { task } : {}),
        ...(finishedTurnId !== undefined ? { finishedTurnId } : {}),
      });
    }

    return attempts;
  });
}
