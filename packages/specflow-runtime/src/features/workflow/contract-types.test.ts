import type {
  AbandonSpecificationResult as AbandonContract,
  AnswerFindingResult as AnswerFindingContract,
  ConfirmWorkflowResult,
  DecideFindingResult as DecideFindingContract,
  FindingList as FindingListContract,
  FinishWorkflowResult,
  RejectWorkflowResult,
  ReturnWorkflowResult,
  TaskDecision as TaskDecisionContract,
  TaskProposal as TaskProposalContract,
  WorkflowActionProjection,
  WorkflowAttentionItem,
  WorkflowError,
  WorkflowHistory as WorkflowHistoryContract,
} from '@nevo/specflow-contracts/workflow';
import type { TaskContextEntry } from '@nevo/specflow-contracts/documents';
import type { TaskListResponse, TaskResourceFacts } from '@nevo/specflow-contracts/tasks';
import type {
  AbandonSpecificationResult,
  ActionProjection,
  AnswerFindingResult,
  AttentionItem,
  AwaitedContextEntry,
  ConfirmAgentResultResult,
  DecideFindingResult,
  DraftConflict,
  FindingList,
  FinishStepResult,
  GateUnsatisfiedError,
  OwnerReturnResult,
  RejectAgentResultResult,
  RunPosition,
  SavedAnswerResult,
  TaskFacts,
  TaskDecision,
  TaskProgress,
  TaskProposal,
  TaskReadiness,
  UnresolvedContextEntry,
  InvalidContextEntry,
  WorkflowHistory,
} from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import type { Mutable } from './wire';

/**
 * The contract types and the Engine's results must describe the same values: each assertion below
 * compiles only when the types are assignable both ways (modulo `readonly`), so a field added or
 * changed on either side fails the typecheck. (`start` is a presentation of the Engine result, typed
 * where it is made.)
 */
type Same<Engine, Contract> = [Mutable<Engine>] extends [Contract]
  ? [Contract] extends [Mutable<Engine>]
    ? true
    : never
  : never;

const same = <Engine, Contract>(_proof: Same<Engine, Contract>): void => undefined;

type Details = NonNullable<WorkflowError['details']>;
type Unresolved = NonNullable<Details['unresolved']>[number];
type AwaitedEntry = NonNullable<Details['awaited']>[number];
type GateRefusal = NonNullable<Details['gate']>;
type InvalidEntry = NonNullable<Details['invalidContext']>[number];
type DraftConflictEntry = NonNullable<Details['draftConflicts']>[number];

describe('workflow contract types', () => {
  it('match the Engine both ways', () => {
    same<ActionProjection, WorkflowActionProjection>(true);
    same<FinishStepResult, FinishWorkflowResult>(true);
    same<DecideFindingResult, DecideFindingContract>(true);
    same<AnswerFindingResult, AnswerFindingContract>(true);
    same<FindingList, FindingListContract>(true);
    same<OwnerReturnResult, ReturnWorkflowResult>(true);
    same<ConfirmAgentResultResult | SavedAnswerResult, ConfirmWorkflowResult>(true);
    same<RejectAgentResultResult | SavedAnswerResult, RejectWorkflowResult>(true);
    same<WorkflowHistory, WorkflowHistoryContract>(true);
    same<AbandonSpecificationResult, AbandonContract>(true);
    same<TaskProposal, TaskProposalContract>(true);
    same<TaskDecision, TaskDecisionContract>(true);
    same<UnresolvedContextEntry, Unresolved>(true);
    same<AwaitedContextEntry, AwaitedEntry>(true);
    same<InvalidContextEntry, InvalidEntry>(true);
    same<DraftConflict, DraftConflictEntry>(true);
    same<Pick<GateUnsatisfiedError, 'phase' | 'step' | 'stepTitle' | 'gates'>, GateRefusal>(true);
    // The Task resource facts of a detail are Engine facts, passed on unchanged.
    same<TaskReadiness, TaskResourceFacts['readiness']>(true);
    same<RunPosition, TaskResourceFacts['position']>(true);
    same<TaskContextEntry, NonNullable<TaskResourceFacts['context']>[number]>(true);
    // The neutral Task facts and the attention items are Engine values on the wire.
    same<TaskFacts, TaskResourceFacts['facts']>(true);
    same<AttentionItem, WorkflowAttentionItem>(true);
    same<TaskProgress, TaskListResponse['progress']>(true);
    expect(true).toBe(true);
  });
});
