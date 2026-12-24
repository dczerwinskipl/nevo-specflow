import { FINDING_TEXT_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import { nextSequence } from '@nevo/workflow';

import { WorkflowError } from '../errors';
import {
  findingDecisionsOf,
  foldFindings,
  pendingFindingChanges,
  type Finding,
} from '../findings/fold';
import type { FindingChange } from '../findings/model';
import { assertOwner } from './actors';
import { isoNow, loadSubject, ofSubject, type WorkflowDependencies } from './loaded-execution';
import type { PostActionResult } from './post-actions';
import type { FindingDecision, FindingDecisionState } from '../state/finding-decision';
import type { OwnerActor, WorkflowSubject } from '../state/model';
import { ownOperationIds, recoveredOperationIds } from '../state/store';

export interface DecideFindingInput {
  readonly subject: WorkflowSubject;
  readonly finding: string;
  readonly state: FindingDecisionState;
  readonly reason: string;
  /** The owner, from trusted Runtime/CLI context; no agent decides a finding here. */
  readonly actor: OwnerActor;
}

export interface DecideFindingResult {
  readonly subject: WorkflowSubject;
  readonly finding: Finding;
  /** The same decision was recorded already: nothing changed. */
  readonly replayed?: true;
  /** What the owner's commit of the decision reported; absent where the host runs none. */
  readonly postActions?: readonly PostActionResult[];
}

const phraseOf = ({ state, finding, subject }: DecideFindingInput): string =>
  `${state === 'rejected' ? 'reject finding' : 'accept the risk of finding'} ${finding}${ofSubject(subject)}`;

/**
 * The owner accepts the risk of an open finding, or rejects it, outside a finish: at any position of
 * a run that has not ended, also while an attempt that is not in a Turn is active. The decision is a
 * file of its own in the run's history and leaves the run's state as it is, so the owner's commit
 * takes it at once, also while an agent's attempt is open. It closes the finding for good. The same decision again changes nothing (`replayed`); another one is refused
 * (`WORKFLOW_FINDING_STATE_INVALID`).
 */
export async function decideFinding(
  dependencies: WorkflowDependencies,
  input: DecideFindingInput,
): Promise<DecideFindingResult> {
  assertOwner(input.actor, 'decides a finding outside a finish');
  const reason = input.reason.trim();
  if (reason === '' || reason.length > FINDING_TEXT_MAX_LENGTH) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The decision needs a reason of at most ${String(FINDING_TEXT_MAX_LENGTH)} characters.`,
    );
  }

  const operation = dependencies.operation ?? ((work) => work());
  const phrase = phraseOf(input);

  return operation(async () => {
    const { result, operationIds } = await dependencies.serialize(async () => {
      const { subject } = input;
      const snapshot = await dependencies.store.read(subject.specId);
      const { run } = loadSubject(dependencies.catalogue, snapshot, subject);
      const decisions = findingDecisionsOf(snapshot, subject);
      const recorded = decisions.find((decision) => decision.finding === input.finding);
      const repeated =
        recorded?.state === input.state &&
        recorded.reason === reason &&
        recorded.actor.details.actorId === input.actor.details.actorId;
      if (repeated) {
        // An empty change finishes the publication a crash may have interrupted.
        const applied = await dependencies.store.apply(subject.specId, {});

        return {
          result: {
            subject,
            finding: findingOf(foldFindings(run, decisions), input.finding),
            replayed: true as const,
          },
          operationIds: recoveredOperationIds(applied, [phrase]),
        };
      }

      if (run.position.state === 'terminal') {
        throw new WorkflowError(
          'WORKFLOW_POSITION_INVALID',
          'The workflow has ended; its findings do not change any more.',
        );
      }

      if (
        pendingFindingChanges(run).some(
          (change) => change.change === 'raised' && change.id === input.finding,
        )
      ) {
        throw new WorkflowError(
          'WORKFLOW_FINDING_STATE_INVALID',
          `The finding ${input.finding} is part of a result that waits for your confirmation. Confirm or reject the result first.`,
        );
      }

      const finding = findingOf(foldFindings(run, decisions), input.finding);
      if (finding.state !== 'open') {
        throw new WorkflowError(
          'WORKFLOW_FINDING_STATE_INVALID',
          `The finding ${finding.id} is ${finding.state} already; only an open finding is decided.`,
        );
      }

      const decision: FindingDecision = {
        ...(subject.kind === 'task' ? { taskId: subject.taskId } : {}),
        finding: finding.id,
        state: input.state,
        reason,
        at: isoNow(dependencies),
        actor: input.actor,
        ...(run.position.state === 'active' || run.position.state === 'awaiting-confirmation'
          ? { after: nextSequence(run) - 2, during: true as const }
          : { after: nextSequence(run) - 1 }),
      };
      const applied = await dependencies.store.apply(subject.specId, {
        findingDecisions: [decision],
        summary: phrase,
      });

      return {
        result: {
          subject,
          finding: findingOf(foldFindings(run, [...decisions, decision]), finding.id),
        },
        operationIds: ownOperationIds(applied),
      };
    });
    const postActions = await dependencies.postActions?.afterOwnerChange?.({
      subject: input.subject,
      operationIds,
      phrase,
    });

    return postActions !== undefined ? { ...result, postActions } : result;
  });
}

export function findingOf(findings: readonly Finding[], id: string): Finding {
  const finding = findings.find((candidate) => candidate.id === id);
  if (!finding) {
    throw new WorkflowError(
      'WORKFLOW_SUBJECT_NOT_FOUND',
      `The run has no finding "${id}"; "workflow findings list" shows them.`,
    );
  }

  return finding;
}

/** Every finding of a subject's run, in the order it was raised, and the ones waiting with a result. */
export function listFindings(
  dependencies: Pick<WorkflowDependencies, 'store' | 'serialize' | 'catalogue'>,
  subject: WorkflowSubject,
): Promise<FindingList> {
  return dependencies.serialize(async () => {
    const snapshot = await dependencies.store.read(subject.specId);
    const { run } = loadSubject(dependencies.catalogue, snapshot, subject);

    return {
      subject,
      findings: foldFindings(run, findingDecisionsOf(snapshot, subject)),
      pending: pendingFindingChanges(run),
    };
  });
}

export interface FindingList {
  readonly subject: WorkflowSubject;
  readonly findings: readonly Finding[];
  /** What a result waiting for the owner's confirmation says about findings. */
  readonly pending: readonly FindingChange[];
}
