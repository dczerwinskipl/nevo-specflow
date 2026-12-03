import { Type } from 'typebox';

import { CreatedSpecSchema } from '../specs/create';
import { AgentStepExecutionResultSchema } from '../workflow/commands';
import { createOperationProgressEventSchema } from './progress';

/** Stable, public step vocabulary of the Specification create operation (not raw journal stages). */
export const SPECIFICATION_CREATE_STEPS = [
  'reserving',
  'preparing-workspace',
  'writing-specification',
  'committing-specification',
  'registering',
  // Only for a Create that carries a first-step intent: the Runtime starts the agent after the
  // Specification is registered.
  'starting-agent',
] as const;
export type SpecificationCreateStep = (typeof SPECIFICATION_CREATE_STEPS)[number];

/**
 * An `existing` target has no workspace to prepare, so that step is not part of its checklist.
 * `committing-specification` exists only when the Engine commits the scaffold (`git.enabled`);
 * `commits` defaults to false, so a project with Git disabled keeps its former checklist.
 * `starting-agent` exists only for a Create that carries a first-step intent (`firstStep`).
 */
export function specificationCreateSteps(
  target: 'existing' | 'new-worktree',
  commits = false,
  firstStep = false,
): readonly SpecificationCreateStep[] {
  return SPECIFICATION_CREATE_STEPS.filter(
    (step) =>
      !(step === 'preparing-workspace' && target === 'existing') &&
      !(step === 'committing-specification' && !commits) &&
      !(step === 'starting-agent' && !firstStep),
  );
}

const specificationCreateEventSchema = createOperationProgressEventSchema(
  Type.Literal('specification-create'),
  Type.Union(SPECIFICATION_CREATE_STEPS.map((step) => Type.Literal(step))),
  CreatedSpecSchema,
);

/**
 * Stable, public step vocabulary of an agent start (Run with agent, Continue, Hand to agent): the
 * checks of the agent and the checkout, the attempt the workflow records (with the owner's commit
 * before it), the Session it runs in (a fresh one only; `skipped` when the Session is continued) and
 * the agent's Turn. The stream is keyed by the start's `requestId`.
 */
export const AGENT_STEP_EXECUTION_STEPS = [
  'checking',
  'recording',
  'opening-session',
  'starting-agent',
] as const;
export type AgentStepExecutionStep = (typeof AGENT_STEP_EXECUTION_STEPS)[number];

const agentStepExecutionEventSchema = createOperationProgressEventSchema(
  Type.Literal('agent-step-execution'),
  Type.Union(AGENT_STEP_EXECUTION_STEPS.map((step) => Type.Literal(step))),
  AgentStepExecutionResultSchema,
);

/**
 * Registry of operation kinds that publish progress. To add a kind: define its step vocabulary and
 * typed result here, then publish into the Runtime registry (see docs/engineering).
 */
export const OPERATION_KINDS = {
  'specification-create': {
    steps: SPECIFICATION_CREATE_STEPS,
    eventSchema: specificationCreateEventSchema,
  },
  'agent-step-execution': {
    steps: AGENT_STEP_EXECUTION_STEPS,
    eventSchema: agentStepExecutionEventSchema,
  },
} as const;
export type OperationKind = keyof typeof OPERATION_KINDS;

/** Strict per-kind event schema, e.g. for contract tests of fixtures. */
export function operationProgressEventSchema<TKind extends OperationKind>(kind: TKind) {
  return OPERATION_KINDS[kind].eventSchema;
}
