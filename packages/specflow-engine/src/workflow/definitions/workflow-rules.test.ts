import {
  WorkflowDefinitionFileSchema,
  type WorkflowDefinitionFile,
} from '@nevo/specflow-contracts/documents';
import { canonicalJson } from '@nevo/workflow';
import { createHash } from 'node:crypto';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import type { DefinitionIssue, ReferenceLookup } from '../../specs/definitions/kind-registry';
import { returnsToOwner } from '../findings/signals';
import { parseWorkflowFile, workflowKind } from './kinds';
import type {
  SpecFlowAnnotations,
  WorkflowDefinition,
  WorkflowStep,
  WorkflowTransition,
} from './model';
import { checkWorkflow, sessionGroupIssues, verdictWarnings } from './workflow-rules';

/** The revision of a compiled definition: sha256 of its canonical JSON (`@nevo/workflow`). */
const revisionOf = (definition: unknown) =>
  createHash('sha256').update(canonicalJson(definition), 'utf8').digest('hex');

const workflowFile = (): WorkflowDefinitionFile => ({
  kind: 'workflow',
  schemaVersion: 1,
  id: 'task-standard',
  version: 1,
  title: 'Standard task',
  description: 'Implement, then review.',
  subject: 'task',
  entryStep: 'implement',
  steps: [
    {
      id: 'implement',
      kind: 'work',
      title: 'Implement',
      executors: ['agent', 'human'],
      archetype: 'implementer',
      purpose: 'Make the change.',
      transitions: [{ id: 'done', to: { step: 'review' }, continuation: 'auto' }],
    },
    {
      id: 'review',
      kind: 'work',
      title: 'Review',
      executors: ['agent'],
      archetype: 'reviewer',
      purpose: 'Review the change.',
      transitions: [
        { id: 'accept', result: 'pass', to: { terminal: 'completed' } },
        { id: 'reject', result: 'fail', to: { step: 'implement' }, feedback: 'required' },
      ],
    },
  ],
});

const base = (): WorkflowDefinition => parseWorkflowFile(workflowFile());

const withSteps = (steps: WorkflowStep[], overrides: Partial<WorkflowDefinition> = {}) => ({
  ...base(),
  ...overrides,
  steps,
});

const specificationWith = (steps: WorkflowStep[], overrides: Partial<WorkflowDefinition> = {}) =>
  withSteps(steps, { annotations: { subject: 'specification' }, ...overrides });

/** A transition with some of its SpecFlow annotations changed. */
const annotated = (
  transition: WorkflowTransition,
  annotations: Partial<SpecFlowAnnotations['transition']>,
  overrides: Partial<WorkflowTransition> = {},
): WorkflowTransition => ({
  ...transition,
  ...overrides,
  annotations: { ...transition.annotations, ...annotations },
});

const [implement, review] = base().steps as [
  Extract<WorkflowStep, { kind: 'work' }>,
  Extract<WorkflowStep, { kind: 'work' }>,
];

describe('session groups and owner confirmation', () => {
  const grouped = (implementGroup: string, reviewGroup?: string): WorkflowDefinition =>
    withSteps([
      { ...implement, annotations: { ...implement.annotations, sessionGroup: implementGroup } },
      {
        ...review,
        annotations: {
          ...review.annotations,
          ...(reviewGroup !== undefined ? { sessionGroup: reviewGroup } : {}),
        },
      },
    ]);
  const policies =
    (reviewer: 'any' | 'own' | 'fresh') =>
    (id: string): 'any' | 'own' | 'fresh' | undefined =>
      id === 'reviewer' ? reviewer : 'any';

  it('refuses a group on a step whose archetype always starts a new Session', () => {
    expect(sessionGroupIssues(grouped('main', 'review'), policies('fresh'))).toEqual([
      expect.objectContaining({ location: '/steps/1/sessionGroup' }),
    ]);
  });

  it('refuses an own archetype in a group with another archetype', () => {
    expect(sessionGroupIssues(grouped('main', 'main'), policies('own'))).toEqual([
      expect.objectContaining({ location: '/steps/1/sessionGroup' }),
    ]);
  });

  it('accepts a group of its own for an own archetype, and any mix of any archetypes', () => {
    expect(sessionGroupIssues(grouped('main', 'review'), policies('own'))).toEqual([]);
    expect(sessionGroupIssues(grouped('main', 'main'), policies('any'))).toEqual([]);
    expect(sessionGroupIssues(base(), policies('fresh'))).toEqual([]);
  });

  it('refuses a group on a human-only step', () => {
    expect(
      checkWorkflow(
        withSteps([
          implement,
          {
            ...review,
            executors: ['human'],
            annotations: { interaction: 'autonomous', sessionGroup: 'main' },
          },
        ]),
      ).map((issue) => issue.location),
    ).toEqual(['/steps/1/sessionGroup']);
  });

  it('the workflow kind judges the group only for a valid archetype', () => {
    const check = (lookup: ReferenceLookup) =>
      workflowKind.check(grouped('main', 'main'), { lookup: () => lookup }) as DefinitionIssue[];
    const own = { state: 'valid', entity: { id: 'reviewer', sessionPolicy: 'own' } } as const;

    expect(check(own)).toEqual([
      expect.objectContaining({ location: '/steps/0/sessionGroup' }),
      expect.objectContaining({ location: '/steps/1/sessionGroup' }),
    ]);
    expect(check({ state: 'valid', entity: { id: 'reviewer' } })).toEqual([]);
    expect(check({ state: 'missing' })).toEqual([]);
    expect(check({ state: 'invalid' })).toEqual([]);
  });

  it('parses the session group and omits it when absent', () => {
    const file = workflowFile();
    file.steps[0] = { ...file.steps[0]!, sessionGroup: 'implementation' } as (typeof file.steps)[0];
    const parsed = parseWorkflowFile(file);

    expect(parsed.steps[0]!.kind === 'work' && parsed.steps[0]!.annotations.sessionGroup).toBe(
      'implementation',
    );
    expect(parsed.steps[1]!.kind === 'work' && parsed.steps[1]!.annotations).not.toHaveProperty(
      'sessionGroup',
    );
  });

  it('parses the confirmation marker and omits it when absent', () => {
    const file = workflowFile();
    file.steps[0]!.transitions = [{ id: 'done', to: { step: 'review' }, confirmation: 'owner' }];
    const parsed = parseWorkflowFile(file);

    expect(parsed.steps[0]!.transitions[0]!.annotations.confirmation).toBe('owner');
    expect(checkWorkflow(parsed)).toEqual([]);
    expect(review.transitions[0]!.annotations).not.toHaveProperty('confirmation');
  });

  it('refuses the confirmation marker on a wait step transition', () => {
    const wait: WorkflowStep = {
      kind: 'wait',
      id: 'wait',
      title: 'Wait',
      purpose: 'Wait.',
      annotations: {},
      transitions: [
        annotated(review.transitions[0]!, { confirmation: 'owner' }, { on: 'tasks-finished' }),
      ],
    };

    expect(checkWorkflow(specificationWith([implement, wait]))).toContainEqual(
      expect.objectContaining({ location: '/steps/1/transitions/0/confirmation' }),
    );
  });
});

describe('checkWorkflow', () => {
  it('accepts a coherent workflow', () => {
    expect(checkWorkflow(base())).toEqual([]);
  });

  it.each<[string, () => WorkflowDefinition, string]>([
    ['an unknown entry step', () => ({ ...base(), entryStep: 'missing' }), '/entryStep'],
    [
      'a repeated step id',
      () => withSteps([implement, { ...review, id: 'implement' }]),
      '/steps/1/id',
    ],
    [
      'a transition to an unknown step',
      () =>
        withSteps([
          {
            ...implement,
            transitions: [
              { ...implement.transitions[0]!, target: { kind: 'step', step: 'nowhere' } },
            ],
          },
          review,
        ]),
      '/steps/0/transitions/0/to/step',
    ],
    [
      'a mix of conditional and unconditional transitions',
      () =>
        withSteps([
          implement,
          { ...review, transitions: [...review.transitions, implement.transitions[0]!] },
        ]),
      '/steps/1/transitions',
    ],
    [
      'a step nobody may do',
      () => withSteps([{ ...implement, executors: [] }, review]),
      '/steps/0/executors',
    ],
    [
      'a step an agent may do without an archetype',
      () => withSteps([{ ...implement, annotations: { interaction: 'autonomous' } }, review]),
      '/steps/0/archetype',
    ],
    [
      'a human-only step with an archetype',
      () => withSteps([{ ...implement, executors: ['human'] }, review]),
      '/steps/0/archetype',
    ],
    [
      'a Task workflow that produces Tasks',
      () =>
        withSteps([
          { ...implement, annotations: { ...implement.annotations, produces: 'tasks' } },
          review,
        ]),
      '/steps/0/produces',
    ],
    [
      "a Specification workflow step that lets its agent change a Task's scope",
      () =>
        specificationWith([
          { ...implement, annotations: { ...implement.annotations, taskScope: 'edit' } },
          review,
        ]),
      '/steps/0/taskScope',
    ],
    [
      'a Task workflow that waits for Tasks',
      () =>
        withSteps([
          implement,
          {
            kind: 'wait',
            id: 'review',
            title: 'W',
            purpose: 'W',
            annotations: {},
            transitions: [{ ...review.transitions[0]!, result: undefined, on: 'tasks-finished' }],
          },
        ]),
      '/steps/1/kind',
    ],
    [
      'a return to an unknown step',
      () => ({
        ...base(),
        returns: [{ step: 'missing', feedback: 'required', annotations: { effects: [] } }],
      }),
      '/returns/0/step',
    ],
    [
      'Task effects in a Task workflow',
      () => ({
        ...base(),
        returns: [
          {
            step: 'implement',
            feedback: 'required',
            annotations: { effects: ['approve-draft-tasks'] },
          },
        ],
      }),
      '/returns/0/effects',
    ],
    [
      'an escalation in a Specification workflow',
      () =>
        specificationWith([
          implement,
          { ...review, transitions: [annotated(review.transitions[1]!, { escalate: true })] },
        ]),
      '/steps/1/transitions/0/escalate',
    ],
    [
      'an escalation without required feedback',
      () =>
        withSteps([
          implement,
          {
            ...review,
            transitions: [
              annotated(review.transitions[1]!, { escalate: true }, { feedback: 'optional' }),
            ],
          },
        ]),
      '/steps/1/transitions/0/escalate',
    ],
    [
      'an escalation that ends the Task',
      () =>
        withSteps([
          implement,
          {
            ...review,
            transitions: [
              annotated(review.transitions[0]!, { escalate: true }, { feedback: 'required' }),
              review.transitions[1]!,
            ],
          },
        ]),
      '/steps/1/transitions/0/escalate',
    ],
    [
      // Rule B never takes an escalation without its result, so it must have one to be taken.
      'an escalation of a work step without a result',
      () =>
        withSteps([
          {
            ...implement,
            transitions: [
              annotated(
                implement.transitions[0]!,
                { escalate: true },
                { feedback: 'required', target: { kind: 'step', step: 'implement' } },
              ),
            ],
          },
          review,
        ]),
      '/steps/0/transitions/0/result',
    ],
  ])('rejects %s', (_name, build, location) => {
    expect(checkWorkflow(build()).map((issue) => issue.location)).toContain(location);
  });

  describe('a drafts gate', () => {
    const draftsGate = {
      id: 'scoped',
      type: 'document' as const,
      documentType: 'task',
      scope: 'drafts' as const,
      requiredSections: [],
      content: 'non-baseline' as const,
    };
    const producing = {
      ...implement,
      annotations: { ...implement.annotations, produces: 'tasks' as const },
    };
    const locations = (definition: WorkflowDefinition) =>
      checkWorkflow(definition).map((issue) => issue.location);

    it('is valid as an exit gate of a step that produces Tasks', () => {
      expect(
        locations(
          specificationWith([
            { ...producing, annotations: { ...producing.annotations, exitGates: [draftsGate] } },
            review,
          ]),
        ),
      ).toEqual([]);
    });

    it.each([
      [
        'an entry gate of a producing step',
        specificationWith([
          { ...producing, annotations: { ...producing.annotations, entryGates: [draftsGate] } },
          review,
        ]),
        '/steps/0/entryGates/0/scope',
      ],
      [
        'an exit gate of a step that produces nothing',
        specificationWith([
          { ...implement, annotations: { ...implement.annotations, exitGates: [draftsGate] } },
          review,
        ]),
        '/steps/0/exitGates/0/scope',
      ],
      [
        'an exit gate of a Task workflow step',
        withSteps([
          { ...implement, annotations: { ...implement.annotations, exitGates: [draftsGate] } },
          review,
        ]),
        '/steps/0/exitGates/0/scope',
      ],
    ])('is a definition error in %s', (_name, definition, location) => {
      expect(locations(definition)).toContain(location);
    });

    it('parses content: non-baseline, and omits it when absent (the revision stays)', () => {
      const file = workflowFile();
      file.subject = 'specification';
      file.steps[0] = {
        ...file.steps[0]!,
        produces: 'tasks',
        exitGates: [
          { type: 'document', documentType: 'task', scope: 'drafts', content: 'non-baseline' },
        ],
      } as unknown as (typeof file.steps)[0];
      expect(Value.Check(WorkflowDefinitionFileSchema, file)).toBe(true);
      const step = parseWorkflowFile(file).steps[0]!;

      expect(step.kind === 'work' && step.annotations.exitGates).toEqual([
        {
          id: 'exit-1',
          type: 'document',
          documentType: 'task',
          scope: 'drafts',
          requiredSections: [],
          content: 'non-baseline',
        },
      ]);
      expect(
        Value.Check(WorkflowDefinitionFileSchema, {
          ...file,
          steps: [
            {
              ...file.steps[0],
              exitGates: [{ type: 'document', documentType: 'task', content: 'authored' }],
            },
            file.steps[1],
          ],
        }),
      ).toBe(false);

      // Absent: no `content` key at all, so a gate that does not declare it compiles as before and
      // its workflow keeps its revision; declaring it is a new revision.
      const absent = parseWorkflowFile({
        ...file,
        steps: [
          {
            ...file.steps[0],
            exitGates: [{ type: 'document', documentType: 'task', scope: 'drafts' }],
          },
          file.steps[1],
        ],
      } as WorkflowDefinitionFile);
      const absentStep = absent.steps[0]!;
      const absentGate =
        absentStep.kind === 'work' ? absentStep.annotations.exitGates?.[0] : undefined;
      expect(absentGate).not.toHaveProperty('content');
      expect(canonicalJson(absentGate)).toBe(
        canonicalJson({
          id: 'exit-1',
          type: 'document',
          documentType: 'task',
          scope: 'drafts',
          requiredSections: [],
        }),
      );
      expect(revisionOf(absent)).not.toBe(revisionOf(parseWorkflowFile(file)));
      expect(revisionOf(absent)).toBe(
        revisionOf(
          parseWorkflowFile({
            ...file,
            steps: [
              {
                ...file.steps[0],
                exitGates: [{ type: 'document', documentType: 'task', scope: 'drafts' }],
              },
              file.steps[1],
            ],
          } as WorkflowDefinitionFile),
        ),
      );
    });
  });

  it('takes openNotesAtCompletion in a Specification workflow only, and omits it when absent', () => {
    const file: WorkflowDefinitionFile = { ...workflowFile(), subject: 'specification' };
    expect(parseWorkflowFile(file).annotations).not.toHaveProperty('openNotesAtCompletion');
    const allowed = parseWorkflowFile({ ...file, openNotesAtCompletion: 'allow' });
    expect(allowed.annotations.openNotesAtCompletion).toBe('allow');
    expect(JSON.stringify(checkWorkflow(allowed))).not.toContain('openNotesAtCompletion');
    expect(
      JSON.stringify(
        checkWorkflow(parseWorkflowFile({ ...workflowFile(), openNotesAtCompletion: 'allow' })),
      ),
    ).toContain('/openNotesAtCompletion');
  });

  it('parses findingSignals, and omits it when absent (the revision stays)', () => {
    const file = workflowFile();
    const declared = { ...file, findingSignals: { samePlaceRounds: 4 } };
    expect(Value.Check(WorkflowDefinitionFileSchema, declared)).toBe(true);
    expect(parseWorkflowFile(declared).annotations.findingSignals).toEqual({ samePlaceRounds: 4 });
    expect(parseWorkflowFile(file).annotations).toEqual({ subject: file.subject });
    const limited = parseWorkflowFile({ ...file, findingSignals: { returnsToOwner: 5 } });
    expect(limited.annotations.findingSignals).toEqual({ returnsToOwner: 5 });
    // The default is applied when it is read and written into no definition.
    expect([limited, parseWorkflowFile(file)].map(returnsToOwner)).toEqual([5, 3]);
    expect(
      Value.Check(WorkflowDefinitionFileSchema, {
        ...file,
        findingSignals: { samePlaceRounds: 0 },
      }),
    ).toBe(false);
  });

  it("parses a Task step's taskScope: edit, accepts it, and omits it when absent (the revision stays)", () => {
    const file = workflowFile();
    file.steps[0] = { ...file.steps[0]!, taskScope: 'edit' } as (typeof file.steps)[0];
    expect(Value.Check(WorkflowDefinitionFileSchema, file)).toBe(true);
    const parsed = parseWorkflowFile(file);

    expect(parsed.steps[0]!.kind === 'work' && parsed.steps[0]!.annotations.taskScope).toBe('edit');
    expect(checkWorkflow(parsed)).toEqual([]);
    // Absent, not `read`: a workflow that does not declare it keeps its revision.
    expect(Object.keys(implement.annotations)).not.toContain('taskScope');
    expect(JSON.stringify(parseWorkflowFile(workflowFile()))).not.toContain('taskScope');
    // Only `edit` exists: read-only is the default, never declared.
    expect(
      Value.Check(WorkflowDefinitionFileSchema, {
        ...file,
        steps: [{ ...file.steps[0], taskScope: 'read' }, file.steps[1]],
      }),
    ).toBe(false);
  });

  it('accepts an escalation with feedback to a step of a Task workflow', () => {
    const escalation = annotated(
      review.transitions[1]!,
      { escalate: true },
      { id: 'escalated', result: 'spec' },
    );

    expect(
      checkWorkflow(
        withSteps([implement, { ...review, transitions: [...review.transitions, escalation] }]),
      ),
    ).toEqual([]);
  });

  it('accepts a work delegation only on an escalating transition (#328)', () => {
    const delegated = { delegated: ['commit' as const] };
    const escalation = annotated(
      review.transitions[1]!,
      { escalate: true, work: delegated },
      { id: 'escalated', result: 'spec' },
    );
    expect(
      checkWorkflow(
        withSteps([implement, { ...review, transitions: [...review.transitions, escalation] }]),
      ),
    ).toEqual([]);

    const plain = annotated(review.transitions[1]!, { work: delegated });
    expect(
      checkWorkflow(withSteps([implement, { ...review, transitions: [plain] }])).map(
        (issue) => issue.location,
      ),
    ).toContain('/steps/1/transitions/0/work');
  });

  describe('wait steps', () => {
    const finished: WorkflowTransition = {
      ...implement.transitions[0]!,
      id: 'finished',
      on: 'tasks-finished',
      target: { kind: 'step', step: 'implement' },
    };
    const escalated: WorkflowTransition = {
      ...finished,
      id: 'escalated',
      on: 'task-escalated',
      feedback: 'required',
    };
    const waitWith = (...transitions: WorkflowTransition[]): WorkflowStep => ({
      kind: 'wait',
      id: 'wait',
      title: 'Wait',
      purpose: 'Wait.',
      annotations: {},
      transitions,
    });
    const locations = (wait: WorkflowStep) =>
      checkWorkflow(specificationWith([implement, review, wait])).map((issue) => issue.location);

    it('allows a tasks-finished transition and a task-escalated one', () => {
      expect(locations(waitWith(finished))).toEqual([]);
      expect(locations(waitWith(finished, escalated))).toEqual([]);
      expect(locations(waitWith(escalated, finished))).toEqual([]);
    });

    it.each<[string, WorkflowTransition[], string]>([
      ['a result', [{ ...finished, result: 'pass' }], '/steps/2/transitions/0'],
      ['no trigger', [{ ...finished, on: undefined }], '/steps/2/transitions/0/on'],
      [
        'feedback on tasks-finished',
        [{ ...finished, feedback: 'required' }],
        '/steps/2/transitions/0/feedback',
      ],
      ['no tasks-finished transition', [escalated], '/steps/2/transitions'],
      [
        'two transitions on one trigger',
        [finished, escalated, { ...escalated, id: 'again' }],
        '/steps/2/transitions/2/on',
      ],
      [
        'a task-escalated transition without required feedback',
        [finished, { ...escalated, feedback: 'optional' }],
        '/steps/2/transitions/1/on',
      ],
      [
        'a task-escalated transition to a terminal',
        [finished, { ...escalated, target: { kind: 'terminal', outcome: 'abandoned' } }],
        '/steps/2/transitions/1/on',
      ],
    ])('rejects %s', (_name, transitions, location) => {
      expect(locations(waitWith(...transitions))).toContain(location);
    });

    it('rejects a wait transition to another wait step', () => {
      const other = { ...waitWith(finished), id: 'other' };
      const wait = waitWith({ ...finished, target: { kind: 'step', step: 'other' } });

      expect(
        checkWorkflow(specificationWith([implement, review, wait, other])).map(
          (issue) => issue.location,
        ),
      ).toContain('/steps/2/transitions/0');
    });

    it('rejects a trigger on a work-step transition', () => {
      expect(
        checkWorkflow(
          withSteps([
            { ...implement, transitions: [{ ...implement.transitions[0]!, on: 'tasks-finished' }] },
            review,
          ]),
        ).map((issue) => issue.location),
      ).toEqual(['/steps/0/transitions/0/on']);
    });

    it('defaults the trigger of a wait-step transition read from a file', () => {
      const parsed = parseWorkflowFile({
        ...workflowFile(),
        subject: 'specification',
        steps: [
          ...workflowFile().steps,
          {
            id: 'wait',
            kind: 'wait-for-tasks',
            title: 'Wait',
            purpose: 'Wait.',
            transitions: [{ id: 'finished', to: { step: 'implement' } }],
          },
        ],
      });

      expect(parsed.steps[2]).toMatchObject({ kind: 'wait' });
      expect(parsed.steps[2]?.transitions[0]?.on).toBe('tasks-finished');
      expect(parsed.steps[0]?.transitions[0]?.on).toBeUndefined();
    });

    it('rejects an entry step that is a wait step', () => {
      expect(
        checkWorkflow(
          specificationWith([implement, review, waitWith(finished)], { entryStep: 'wait' }),
        ),
      ).toEqual([expect.objectContaining({ location: '/entryStep' })]);
    });

    it('rejects a return to a wait step, which nobody could start', () => {
      expect(
        checkWorkflow(
          specificationWith([implement, review, waitWith(finished)], {
            returns: [{ step: 'wait', feedback: 'required', annotations: { effects: [] } }],
          }),
        ),
      ).toEqual([expect.objectContaining({ location: '/returns/0/step' })]);
    });
  });
});

describe('step gates', () => {
  const gated = (gates: Record<string, unknown>): WorkflowDefinitionFile => {
    const file = workflowFile();
    const [first, second] = file.steps;

    return {
      ...file,
      steps: [first!, { ...second!, ...gates }],
    };
  };

  const documentGate = { type: 'document', documentType: 'research' } as const;

  it('parses defaults: derived ids, scope subject, no sections; a step without gates has none', () => {
    const workflow = parseWorkflowFile(
      gated({
        entryGates: [documentGate],
        exitGates: [{ ...documentGate, scope: 'specification', when: ['pass'] }, documentGate],
      }),
    );
    const gatedReview = workflow.steps[1] as Extract<WorkflowStep, { kind: 'work' }>;

    expect(gatedReview.annotations.entryGates).toEqual([
      { id: 'entry-1', ...documentGate, scope: 'subject', requiredSections: [] },
    ]);
    expect(gatedReview.annotations.exitGates).toEqual([
      {
        id: 'exit-1',
        ...documentGate,
        scope: 'specification',
        requiredSections: [],
        when: ['pass'],
      },
      { id: 'exit-2', ...documentGate, scope: 'subject', requiredSections: [] },
    ]);
    expect(checkWorkflow(workflow)).toEqual([]);
    // Omitted, not empty: a workflow without gates keeps its revision.
    expect(Object.keys(implement.annotations)).not.toContain('entryGates');
    expect(Object.keys(implement.annotations)).not.toContain('exitGates');
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      'a `when` result the step does not declare',
      { exitGates: [{ ...documentGate, when: ['pass', 'later'] }] },
      '/steps/1/exitGates/0/when',
    ],
    [
      'a repeated gate id',
      {
        entryGates: [{ ...documentGate, id: 'docs' }],
        exitGates: [{ ...documentGate, id: 'docs' }],
      },
      '/steps/1/exitGates/0/id',
    ],
  ])('rejects %s', (_name, gates, location) => {
    expect(checkWorkflow(parseWorkflowFile(gated(gates)))).toEqual([
      expect.objectContaining({ location }),
    ]);
  });

  it('rejects a `when` on a step with one unconditional transition', () => {
    const file = workflowFile();
    const [first, second] = file.steps;
    const workflow = parseWorkflowFile({
      ...file,
      steps: [{ ...first!, exitGates: [{ ...documentGate, when: ['pass'] }] } as never, second!],
    });

    expect(checkWorkflow(workflow)).toEqual([
      expect.objectContaining({ location: '/steps/0/exitGates/0/when' }),
    ]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown gate type', { exitGates: [{ type: 'command', documentType: 'research' }] }],
    ['a `when` on an entry gate', { entryGates: [{ ...documentGate, when: ['pass'] }] }],
    ['an unknown scope', { exitGates: [{ ...documentGate, scope: 'project' }] }],
    ['a blank required section', { exitGates: [{ ...documentGate, requiredSections: ['  '] }] }],
    ['a multi-line step title', { title: 'Two\nlines' }],
    ['a blank step title', { title: '   ' }],
  ])('the file schema rejects %s', (_name, gates) => {
    expect(Value.Check(WorkflowDefinitionFileSchema, gated(gates))).toBe(false);
    // The same file without the gates is valid, so the gates are what the schema refuses.
    expect(Value.Check(WorkflowDefinitionFileSchema, gated({}))).toBe(true);
  });
});

describe('the verdict of a result', () => {
  type Transition = WorkflowDefinitionFile['steps'][number]['transitions'][number];
  type Step = WorkflowDefinitionFile['steps'][number];
  const done = (id: string, step: string): Transition => ({ id, to: { step } });
  /** `implement -> review`, with the review's results given, and more steps after it. */
  const reviewing = (transitions: Transition[], ...more: Step[]) => {
    const file = workflowFile();
    file.steps[1] = { ...file.steps[1]!, transitions };
    file.steps.push(...more);

    return file;
  };

  const extra = (id: string, ...transitions: Transition[]): Step => ({
    ...workflowFile().steps[0]!,
    id,
    transitions,
  });
  const ok: Transition = { id: 'ok', result: 'ok', to: { terminal: 'completed' } };
  const no: Transition = { id: 'no', result: 'no', to: { step: 'implement' } };
  const warnings = (file: WorkflowDefinitionFile) => {
    const definition = parseWorkflowFile(file);
    expect(checkWorkflow(definition)).toEqual([]);

    return verdictWarnings(definition);
  };

  it('is refused where nothing is chosen or the result escalates', () => {
    const at = (file: WorkflowDefinitionFile) =>
      checkWorkflow(parseWorkflowFile(file)).map(({ location }) => location);
    const single = workflowFile();
    single.steps[0]!.transitions[0]!.verdict = 'passes';

    expect(at(single)).toEqual(['/steps/0/transitions/0/verdict']);
    expect(
      at(reviewing([ok, { ...no, feedback: 'required', escalate: true, verdict: 'returns' }])),
    ).toEqual(['/steps/1/transitions/1/verdict']);
  });

  it('keeps the revision of a workflow that declares none, and changes it once declared', () => {
    const declared = workflowFile();
    declared.steps[1]!.transitions[0]!.verdict = 'passes';

    expect(canonicalJson(base())).not.toContain('verdict');
    expect(revisionOf(parseWorkflowFile(declared))).not.toBe(revisionOf(base()));
  });

  it.each<[string, WorkflowDefinitionFile]>([
    ['the feedback tells the results apart', reviewing([ok, { ...no, feedback: 'required' }])],
    [
      'both sides are declared, with a neutral result beside them',
      reviewing([
        { ...ok, feedback: 'required', verdict: 'passes' },
        { ...no, feedback: 'required', verdict: 'returns' },
        { id: 'later', result: 'later', to: { step: 'review' }, feedback: 'required' },
      ]),
    ],
    [
      'a choice between two ways forward',
      reviewing(
        [ok, { id: 'more', result: 'more', to: { step: 'polish' } }],
        extra('polish', { id: 'end', to: { terminal: 'completed' } }),
      ),
    ],
    [
      'a result that only repeats the step',
      reviewing([ok, { id: 'again', result: 'again', to: { step: 'review' } }]),
    ],
  ])('gives no warning when %s', (_name, file) => {
    expect(warnings(file)).toEqual([]);
  });

  it.each<[string, WorkflowDefinitionFile, RegExp]>([
    [
      'every result needs feedback',
      reviewing([
        { ...ok, feedback: 'required' },
        { ...no, feedback: 'required' },
      ]),
      /its results \(ok, no\) do not tell/u,
    ],
    ['no result needs feedback', reviewing([ok, no]), /its results \(ok, no\) do not tell/u],
    [
      'the work goes back through a step only the review leads to',
      reviewing([ok, { ...no, to: { step: 'fix' } }], extra('fix', done('fixed', 'review'))),
      /do not tell/u,
    ],
    [
      'a later step may return too',
      reviewing(
        [{ ...ok, to: { step: 'accept' } }, no],
        extra(
          'accept',
          { id: 'yes', result: 'yes', to: { terminal: 'completed' } },
          { id: 'back', result: 'back', to: { step: 'implement' }, feedback: 'required' },
        ),
      ),
      /its results \(ok, no\) do not tell/u,
    ],
    [
      'only `returns` is declared',
      reviewing([ok, { ...no, feedback: 'required', verdict: 'returns' }]),
      /only `verdict: returns` is declared \(no\).*Undeclared: ok\./u,
    ],
    [
      'only `passes` is declared',
      reviewing([{ ...ok, verdict: 'passes' }, no]),
      /only `verdict: passes` is declared \(ok\).*Undeclared: no\./u,
    ],
  ])('warns, naming the step and its results, when %s', (_name, file, message) => {
    expect(warnings(file)).toEqual([
      {
        code: 'verdict-unclear',
        location: '/steps/1/transitions',
        message: expect.stringMatching(message) as string,
      },
    ]);
    expect(warnings(file)[0]!.message).toContain('Step "review"');
  });
});
