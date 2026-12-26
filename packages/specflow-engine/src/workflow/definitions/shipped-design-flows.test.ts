import { beforeAll, describe, expect, it } from 'vitest';

import { confirmAgentResult } from '../agent/confirmation/confirmation';
import { finalizeAgentAttempt } from '../agent/finalize/finalize';
import { memoryAgentDependencies } from '../agent/memory.test-support';
import { proposeAgentFinish } from '../agent/proposal/propose';
import { startAgentAttempt } from '../agent/start';
import { inspectActions } from '../operations/actions';
import { finishStep, type FinishStepInput } from '../operations/finish';
import {
  memoryDependencies,
  owner,
  positionOf,
  seedExecutionCatalogue,
  specification,
} from '../operations/operations.test-support';
import { startSpecificationExecution } from '../operations/start';
import type { AgentActor } from '../state/model';
import type { ExecutionCatalogue } from './catalogue';

// The two shipped flows that start with the look of a product.
const IDENTITY = 'specification-visual-identity';
const PRODUCT = 'specification-new-product';
const DESIGN_STEPS = ['brief', 'directions', 'screens', 'look-review'];

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const REQUEST = '5d4fae96-ae87-4a99-9b7c-5fbec16dc005';
const designer: AgentActor = {
  class: 'agent',
  details: { archetype: 'design-director', provider: 'claude', sessionId: 'session-d' },
};

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const workflowOf = (id: string) => {
  const workflow = catalogue.workflow(id);
  if (!workflow) {
    throw new Error(`The seeds have no valid workflow "${id}".`);
  }

  return workflow;
};

/** A document of the Specification with these sections. */
const written = (type: string, headings: readonly string[] = []) => ({
  type,
  id: type,
  present: true,
  text: headings.map((heading) => `## ${heading}\n`).join('\n'),
});

describe('the shipped design flows', () => {
  it('share the design steps, which differ only in where an approved look goes and who confirms it there', () => {
    const designOf = (id: string) => {
      const steps = workflowOf(id).steps.slice(0, DESIGN_STEPS.length);

      return steps.map((step) => ({
        ...step,
        transitions: step.transitions.map((transition) => {
          if (transition.id !== 'approved') {
            return transition;
          }

          const { confirmation: _confirmation, ...annotations } = transition.annotations;

          return { ...transition, target: 'the next part of the flow', annotations };
        }),
      }));
    };

    expect(designOf(IDENTITY).map(({ id }) => id)).toEqual(DESIGN_STEPS);
    expect(designOf(PRODUCT)).toEqual(designOf(IDENTITY));
  });

  it('ask the owner once for the direction, for every accepted look and for the behaviour', () => {
    const confirmed = [IDENTITY, PRODUCT].map((id) =>
      workflowOf(id).steps.flatMap((step) =>
        step.transitions
          .filter(({ annotations }) => annotations.confirmation === 'owner')
          .map((transition) => `${step.id}/${transition.id}`),
      ),
    );

    expect(confirmed).toEqual([
      ['directions/chosen'],
      [
        'directions/chosen',
        'look-review/approved',
        'screens-review/approved',
        'behaviour/described',
      ],
    ]);

    // Without a confirmation of its review, the look of the first flow is accepted by a person here.
    const next = workflowOf(IDENTITY)
      .steps.find(({ id }) => id === 'look-review')
      ?.transitions.find(({ id }) => id === 'approved')?.target;
    expect(next).toEqual({ kind: 'step', step: 'acceptance' });
    expect(workflowOf(IDENTITY).steps.find(({ id }) => id === 'acceptance')).toMatchObject({
      executors: ['human'],
    });
    expect(workflowOf(IDENTITY).returns.map(({ step }) => step)).toContain('screens');
  });

  it('review the look by a role that works only in Sessions of its own', () => {
    for (const id of [IDENTITY, PRODUCT]) {
      for (const step of workflowOf(id).steps.filter((one) => one.id.endsWith('-review'))) {
        const role = step.kind === 'work' ? step.annotations.archetype : undefined;
        expect(catalogue.archetype(role ?? '')?.sessionPolicy, `${id}/${step.id}`).toBe('own');
      }
    }
  });

  it('describe the behaviour of a new product before its solution, with a way back to the screens', async () => {
    const workflow = memoryDependencies(catalogue);
    const { gateDocuments } = workflow.references;
    workflow.references.archetypeId = 'new-product';
    gateDocuments.push(
      written('overview'),
      written('research', ['Sources', 'Findings']),
      written('visual-identity', [
        'Direction',
        'Rules',
        'Screen patterns',
        'Reference screens',
        'Rejected directions',
      ]),
      written('mockup'),
      written('ux', ['Flows', 'Screens and states', 'Copy']),
    );
    const finish = async (step: string, input: FinishStepInput['input'] = {}) => {
      const started = await startSpecificationExecution(workflow, {
        specId: specification.specId,
        archetype: 'new-product',
        actor: owner,
      });
      if (started.kind === 'terminal') {
        throw new Error('The run ended.');
      }

      expect(started.context.step.id).toBe(step);

      return finishStep(workflow, {
        subject: specification,
        step,
        attempt: started.context.attempt,
        input,
        actor: owner,
      });
    };

    for (const step of ['brief', 'directions', 'screens']) {
      await finish(step);
    }

    await finish('look-review', { result: 'pass' });
    await finish('product-screens');
    await finish('screens-review', { result: 'pass' });

    // The sections of the template alone do not say that permissions and background work were settled.
    const template = ['Scenarios', 'Rules', 'Edge cases', 'Acceptance scenarios'];
    const before = gateDocuments.length;
    gateDocuments.push(written('behaviour', template));
    await expect(finish('behaviour', { result: 'described' })).rejects.toMatchObject({
      code: 'WORKFLOW_GATE_UNSATISFIED',
    });

    // A rule that changes a screen goes back with feedback, and the gate does not hold it.
    await finish('behaviour', { result: 'screens-change', feedback: 'The list needs a filter.' });
    await finish('product-screens');
    await finish('screens-review', { result: 'pass' });

    gateDocuments[before] = written('behaviour', [
      ...template,
      'Permissions',
      'Background processes',
    ]);
    await finish('behaviour', { result: 'described' });
    gateDocuments.push(written('architecture', ['Chosen structure']));
    await finish('solution');
    expect(await positionOf(workflow, specification)).toMatchObject({ step: 'breakdown' });
  });

  it('refuse a direction without its mockup, then hold it for the owner', async () => {
    const fixture = memoryAgentDependencies(catalogue, ATTEMPT_ID);
    const { dependencies, workflow, claims, state } = fixture;
    const { references } = workflow;
    references.archetypeId = 'visual-identity';
    references.gateDocuments.push(
      written('overview'),
      written('research', ['Sources', 'Findings']),
      written('visual-identity', ['Direction', 'Rejected directions']),
    );
    const specId = specification.specId;
    await startSpecificationExecution(workflow, {
      specId,
      archetype: 'visual-identity',
      actor: owner,
    });
    await finishStep(workflow, {
      subject: specification,
      step: 'brief',
      attempt: 1,
      input: {},
      actor: owner,
    });
    claims.set(INVOCATION, { phase: 'dispatched' });
    await startAgentAttempt(dependencies, {
      subject: specification,
      archetype: 'visual-identity',
      actor: designer,
      expected: { step: 'directions' },
      workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
      turn: { invocationId: INVOCATION, turnId: 'turn-1' },
    });
    const at = { subject: specification, step: 'directions', attempt: 1 } as const;
    const propose = () =>
      proposeAgentFinish(dependencies, {
        turn: { attemptId: ATTEMPT_ID, invocationId: INVOCATION, actor: designer, ...at },
        input: {},
      });

    await expect(propose()).rejects.toMatchObject({ code: 'WORKFLOW_GATE_UNSATISFIED' });

    references.gateDocuments.push(written('mockup'));
    await propose();
    state.claimDispatched = false;
    await finalizeAgentAttempt(dependencies, {
      attemptId: ATTEMPT_ID,
      intent: { operationId: INVOCATION, ownerId: 'session-d', binding: 'c'.repeat(64) },
      receipt: { invocationId: INVOCATION, process: 'stopped', outcome: 'completed' },
    });
    const { position } = await inspectActions(workflow, specification);
    if (position.kind !== 'awaiting-confirmation') {
      throw new Error(`Nothing awaits the owner (${position.kind}).`);
    }

    await confirmAgentResult(dependencies, {
      ...at,
      actor: owner,
      requestId: REQUEST,
      confirmsDigest: position.confirmsDigest,
    });
    expect(await positionOf(workflow, specification)).toMatchObject({ step: 'screens' });
  });
});
