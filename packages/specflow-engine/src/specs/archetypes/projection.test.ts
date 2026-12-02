import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';
import { ArchetypeCatalogueSchema } from '@nevo/specflow-contracts/documents';

import { seedCatalogueForTesting } from '../../definitions/testing-install';
import {
  createExecutionCatalogue,
} from '../../workflow/definitions/catalogue';
import type { WorkflowDefinition } from '../../workflow/definitions/model';
import { toArchetypeCatalogue } from './projection';

const catalogue = await seedCatalogueForTesting();

describe('public catalogue projection', () => {
  const projected = toArchetypeCatalogue({ catalogue });

  it('conforms to the contract schema and carries the revision', () => {
    expect([...Value.Errors(ArchetypeCatalogueSchema, projected)]).toEqual([]);
    expect(projected.revision).toBe(catalogue.revision);
    expect(projected.defaultArchetypeId).toBeUndefined();
  });

  it('keys documents by template id and defaults the title to the document type title', () => {
    const feature = projected.archetypes.find((item) => item.id === 'feature')!;
    const ux = feature.documents.find((item) => item.id === 'ux')!;
    expect(ux).toMatchObject({ type: 'ux', title: 'UX', include: 'optional', preselected: true });
    const overview = feature.documents.find((item) => item.id === 'overview')!;
    expect(overview.include).toBe('always');
    expect('preselected' in overview).toBe(false);
  });
});

describe('first step of the bound workflow', () => {
  const workflow = (executors: readonly string[], subject = 'specification'): WorkflowDefinition =>
    ({
      id: 'flow',
      entryStep: 'first',
      annotations: { subject },
      steps: [{ id: 'first', kind: 'work', title: 'First', executors }],
    }) as unknown as WorkflowDefinition;
  const execution = (definition: WorkflowDefinition, bound = true) =>
    createExecutionCatalogue({
      workflows: [definition],
      archetypes: [],
      taskTypes: [],
      specificationArchetypes: catalogue.archetypes.map((archetype) => ({
        id: archetype.id,
        execution: bound ? { workflow: 'flow' } : undefined,
      })),
    });
  const firstStepOf = (source: ReturnType<typeof execution> | undefined) =>
    toArchetypeCatalogue({ catalogue, ...(source ? { execution: source } : {}) }).archetypes[0]!
      .firstStep;

  it('is an agent step when its executors include agent', () => {
    expect(firstStepOf(execution(workflow(['agent', 'human'])))).toEqual({
      id: 'first',
      title: 'First',
      agent: true,
    });
  });

  it('is not an agent step when only a human can execute it', () => {
    expect(firstStepOf(execution(workflow(['human'])))?.agent).toBe(false);
  });

  it('is absent without a binding, without a source and with an invalid binding', () => {
    expect(firstStepOf(execution(workflow(['agent']), false))).toBeUndefined();
    expect(firstStepOf(undefined)).toBeUndefined();
    expect(firstStepOf(execution(workflow(['agent'], 'task')))).toBeUndefined();
  });

  it('conforms to the contract schema', () => {
    const projected = toArchetypeCatalogue({
      catalogue,
      execution: execution(workflow(['agent'])),
    });
    expect([...Value.Errors(ArchetypeCatalogueSchema, projected)]).toEqual([]);
  });
});
