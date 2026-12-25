import { stringify } from 'yaml';
import type {
  AgentRoleSettings,
  DefinitionSettings,
  DocumentTypeSettings,
  SpecificationTypeSettings,
  TaskTypeSettings,
  WorkflowSettings,
  WorkflowStepSettings,
} from '@nevo/specflow-contracts/settings';

type Definitions = Extract<DefinitionSettings, { status: 'available' }>;
type WithoutFile<T> = Omit<T, 'file' | 'yaml'>;

/** What the Runtime adds to a definition: its file and the file's content. */
const fileOf = (kind: string, id: string, content: Record<string, unknown>) => ({
  file: `.nevo/definitions/${kind}/${id}.yaml`,
  yaml: stringify({ kind, schemaVersion: 1, id, ...content }),
});

export function workflow(value: WithoutFile<WorkflowSettings>): WorkflowSettings {
  const { id, title, description, subject, steps } = value;

  return {
    ...value,
    ...fileOf('workflow', id, {
      version: 1,
      title,
      description,
      subject,
      steps: steps.map((step) => ({
        id: step.id,
        kind: step.kind,
        title: step.title,
        ...(step.kind === 'work' ? { executors: step.executors } : {}),
        ...(step.role ? { archetype: step.role.id } : {}),
        purpose: step.purpose,
      })),
    }),
  };
}

export function specificationType(
  value: WithoutFile<SpecificationTypeSettings>,
): SpecificationTypeSettings {
  const { id, title, description, useWhen, instructions, documents } = value;

  return {
    ...value,
    ...fileOf('specification-archetype', id, {
      version: 1,
      title,
      description,
      useWhen,
      instructions,
      templates: documents.map((document) => ({
        id: document.id,
        documentType: document.documentType,
        filename: document.filename,
        include: document.selection === 'always' ? 'always' : 'optional',
        ...(document.selection === 'preselected' ? { preselected: true } : {}),
      })),
      ...(value.workflow === undefined
        ? {}
        : { execution: { workflow: value.workflow, taskTypes: value.taskTypes } }),
    }),
  };
}

export function taskType(value: WithoutFile<TaskTypeSettings>): TaskTypeSettings {
  const { id, ...content } = value;

  return { ...value, ...fileOf('task-type', id, content) };
}

export function documentType(value: WithoutFile<DocumentTypeSettings>): DocumentTypeSettings {
  const { id, ...content } = value;

  return { ...value, ...fileOf('document-type', id, content) };
}

export function agentRole({
  sessionPolicy,
  ...value
}: Omit<WithoutFile<AgentRoleSettings>, 'sessionPolicy'> & {
  sessionPolicy?: AgentRoleSettings['sessionPolicy']['value'];
}): AgentRoleSettings {
  const { id, ...content } = value;

  return {
    ...value,
    sessionPolicy: { value: sessionPolicy ?? 'any', declared: sessionPolicy !== undefined },
    ...fileOf('agent-archetype', id, { ...content, sessionPolicy }),
  };
}

export const agentStep = (
  id: string,
  title: string,
  role: NonNullable<WorkflowStepSettings['role']>,
  purpose: string,
): WorkflowStepSettings => ({
  id,
  title,
  purpose,
  kind: 'work',
  executors: ['agent', 'human'],
  role,
});

const overviewDocument = {
  id: 'overview',
  documentType: 'overview',
  filename: 'overview.md',
  selection: 'always',
} as const;

const optionalDocument = (
  documentType: string,
  selection: 'preselected' | 'optional' = 'optional',
) => ({ id: documentType, documentType, filename: `${documentType}.md`, selection });

const specWriter = { id: 'spec-writer', title: 'Spec writer' };
const reviewer = { id: 'reviewer', title: 'Reviewer' };

type RoleAgents = Record<
  'claude' | 'codex' | 'antigravity',
  AgentRoleSettings['providers'][number]
>;

/** The agents of a role that judges or designs, and of one that builds. */
const thinking: RoleAgents = {
  claude: { provider: 'claude', model: 'opus', effort: 'high' },
  codex: { provider: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
  antigravity: { provider: 'antigravity', model: 'gemini-4-neon-high' },
};
const building: RoleAgents = {
  claude: { provider: 'claude', model: 'sonnet', effort: 'medium' },
  codex: { provider: 'codex', model: 'gpt-6.3-astra', effort: 'medium' },
  antigravity: { provider: 'antigravity', model: 'gemini-4-neon-medium' },
};

const roleOf = (
  id: string,
  title: string,
  description: string,
  { claude, codex, antigravity }: RoleAgents,
  overrides: Partial<Parameters<typeof agentRole>[0]> = {},
) =>
  agentRole({
    id,
    title,
    description,
    profile: `.agents/skills/nevo-agents-${id}/SKILL.md`,
    preferredProvider: 'claude',
    providers: [claude, codex, antigravity],
    ...overrides,
  });

/** The definitions of the SpecFlow repository itself, shortened to what Settings shows. */
export const repositoryDefinitions: Definitions = {
  status: 'available',
  workflows: [
    workflow({
      id: 'specification-standard',
      title: 'Standard Specification',
      description:
        'Requirements with the owner, Specification, solution design, a breakdown into draft Tasks with a review that approves them, then waiting for the Tasks and owner acceptance.',
      subject: 'specification',
      steps: [
        agentStep(
          'requirements',
          'Gather requirements',
          specWriter,
          'A shared, owner-confirmed picture of the goal, scope and acceptance.',
        ),
        agentStep(
          'specification',
          'Write the Specification',
          specWriter,
          'Documents that state what to build and how to tell it is done.',
        ),
        agentStep(
          'solution',
          'Design the solution',
          { id: 'solution-designer', title: 'Solution designer' },
          'A chosen approach, with its trade-offs and decisions written down.',
        ),
        agentStep(
          'breakdown',
          'Break the solution down',
          { id: 'task-planner', title: 'Task planner' },
          'Draft Tasks that together cover the solution, each one verifiable.',
        ),
        agentStep(
          'breakdown-review',
          'Review the breakdown',
          reviewer,
          'No gaps or conflicts between the Specification, solution and Tasks.',
        ),
        {
          id: 'implementation',
          title: 'Waiting for Tasks',
          purpose: 'The Specification is built, Task by Task.',
          kind: 'wait-for-tasks',
          executors: [],
        },
        {
          id: 'acceptance',
          title: 'Acceptance',
          purpose: 'Confirmation that the delivered work does what the owner asked for.',
          kind: 'work',
          executors: ['human'],
        },
      ],
    }),
    workflow({
      id: 'task-standard',
      title: 'Standard Task',
      description:
        'Implement the Task, then an independent review; a rejected review goes back to implementation with its feedback.',
      subject: 'task',
      steps: [
        agentStep(
          'implement',
          'Implement',
          { id: 'implementer', title: 'Implementer' },
          'The Task’s change works and stays within its scope.',
        ),
        agentStep(
          'review',
          'Review',
          reviewer,
          'The change is confirmed correct, in scope and within repository rules.',
        ),
      ],
    }),
    workflow({
      id: 'task-ui',
      title: 'UI Task',
      description:
        'Implement the UI Task from its UX contract, then an independent review; a rejected review goes back to implementation.',
      subject: 'task',
      steps: [
        agentStep(
          'implement',
          'Implement',
          { id: 'implementer-ui', title: 'UI implementer' },
          'Working screens that follow their UX contract.',
        ),
        agentStep(
          'review',
          'Review',
          reviewer,
          'The UI is confirmed to match its UX contract and the design system.',
        ),
      ],
    }),
  ],
  specificationTypes: [
    specificationType({
      id: 'architecture',
      title: 'Architecture',
      description:
        'A structural change or design question: an architecture analysis plus recorded decisions, suggested and preselected.',
      useWhen:
        'The work reshapes modules, ownership or dependencies, or answers a design question without a user-facing change.',
      instructions:
        'Start with the overview, state the problem in the architecture document, record each decision in decisions as it is made and use research for evidence.',
      documents: [
        overviewDocument,
        optionalDocument('architecture', 'preselected'),
        optionalDocument('decisions', 'preselected'),
        optionalDocument('research'),
        optionalDocument('note'),
      ],
      workflow: 'specification-standard',
      taskTypes: ['implementation', 'ui-implementation'],
    }),
    specificationType({
      id: 'feature',
      title: 'Feature',
      description:
        'A full slice of a product capability: observable behaviour, user experience and backend design, in addition to the overview.',
      useWhen:
        'One change spans what the product does, how it looks and how the server supports it.',
      instructions:
        'Start with the overview, then behaviour, then UX, then backend, keeping each to its own concern and linking between them.',
      documents: [
        overviewDocument,
        optionalDocument('behaviour', 'preselected'),
        optionalDocument('ux', 'preselected'),
        optionalDocument('backend', 'preselected'),
        optionalDocument('user-story'),
        optionalDocument('decisions'),
        optionalDocument('research'),
      ],
      workflow: 'specification-standard',
    }),
    specificationType({
      id: 'minimal',
      title: 'Minimal',
      description: 'A single overview document.',
      useWhen:
        'The work is small, well understood, or exploratory, and you do not yet know which further documents it needs.',
      instructions:
        'Write the overview first. If the work grows beyond one document, add documents from the suggestions or classify existing files.',
      documents: [
        overviewDocument,
        optionalDocument('decisions'),
        optionalDocument('research'),
        optionalDocument('note'),
      ],
      workflow: 'specification-standard',
    }),
  ],
  taskTypes: [
    taskType({
      id: 'implementation',
      title: 'Implementation',
      description: 'A scoped backend, engine or tooling change with an independent review.',
      useWhen: 'The Task changes production code that is not UI.',
      workflow: 'task-standard',
    }),
    taskType({
      id: 'ui-implementation',
      title: 'UI implementation',
      description:
        'A scoped UI or design-system change built from an established UX contract, with an independent review.',
      useWhen: 'The Task changes screens, components or styles.',
      workflow: 'task-ui',
    }),
  ],
  documentTypes: [
    documentType({
      id: 'architecture',
      title: 'Architecture',
      icon: 'boxes',
      description:
        'Structural analysis: boundaries, options considered, constraints and the chosen structure.',
      useWhen:
        'The work reshapes modules, ownership or dependencies, or answers a design question.',
      instructions:
        'Describe the structure: the problem, the boundaries and owners involved, the options considered with their trade-offs, the chosen structure and the constraints it imposes.',
      defaultFilename: 'architecture.md',
    }),
    documentType({
      id: 'backend',
      title: 'Backend',
      icon: 'server',
      description:
        'Server-side design: contracts, data and ownership, invariants, error cases, recovery and verification.',
      useWhen: 'The change needs new or changed APIs, persistence, Engine or Runtime behaviour.',
      instructions:
        'Describe the server-side contract: the owning module, data and persistence, API and event shapes, invariants, error codes and recovery, and how each is verified.',
      defaultFilename: 'backend.md',
    }),
    documentType({
      id: 'behaviour',
      title: 'Behaviour',
      icon: 'list-ordered',
      description:
        'Observable product behaviour: scenarios, rules, edge cases and acceptance scenarios, independent of layout and implementation.',
      useWhen: 'The change alters what the product does for a user or a caller.',
      instructions:
        'Describe what the product does as observable scenarios, the rules behind them and the edge and failure cases, in the terms of the user or caller.',
      defaultFilename: 'behaviour.md',
    }),
    documentType({
      id: 'decisions',
      title: 'Decisions',
      icon: 'scale',
      description: 'Recorded decisions: context, options, decision and consequences.',
      useWhen: 'A choice with lasting consequences was made and should not be rediscovered.',
      instructions:
        'Record each decision as context, the options considered, the decision and its consequences, one decision per section.',
      defaultFilename: 'decisions.md',
    }),
    documentType({
      id: 'note',
      title: 'Note',
      description: 'Supporting free-form material that fits no other type.',
      useWhen: 'A file belongs to the Specification but has no more specific type.',
      instructions: 'Start with one sentence saying why the note belongs to this Specification.',
      defaultFilename: 'note.md',
    }),
    documentType({
      id: 'overview',
      title: 'Overview',
      icon: 'telescope',
      description:
        'Entry point of the Specification: context, goal, non-goals, constraints, affected areas, acceptance criteria.',
      useWhen: 'Always. Every Specification has exactly one, and it cannot be deleted.',
      instructions:
        'Write this first and keep it current. State the context and the goal in plain terms, list explicit non-goals and constraints, name the affected areas, and write acceptance criteria that can be checked.',
      defaultFilename: 'overview.md',
    }),
    documentType({
      id: 'research',
      title: 'Research',
      icon: 'file-search',
      description:
        'Findings and evidence gathered before or during the work: questions, sources, results.',
      useWhen: 'Facts must be established before a decision or implementation.',
      instructions:
        'Record the questions asked, the sources consulted and the findings, separating fact from interpretation.',
      defaultFilename: 'research.md',
    }),
    documentType({
      id: 'user-story',
      title: 'User story',
      icon: 'user-pen',
      description:
        'One or more user stories (as a ... I want ... so that ...) with their acceptance criteria.',
      useWhen: 'The team works from stories and wants them kept next to the specification.',
      instructions: 'Keep stories small and independent and link them to the behaviour they imply.',
      defaultFilename: 'user-story.md',
    }),
    documentType({
      id: 'ux',
      title: 'UX',
      icon: 'panels-top-left',
      description:
        'The user-experience contract: flows, screens, states, copy, responsive behaviour and accessibility.',
      useWhen: 'The change has a user-facing interface or alters an existing one.',
      instructions:
        'Describe the user journey: flows, each screen and its states, the exact copy, responsive behaviour and accessibility.',
      defaultFilename: 'ux.md',
    }),
  ],
  agentRoles: [
    roleOf(
      'implementer-ui',
      'UI implementer',
      'Implements scoped UI and design-system changes from an established UX contract.',
      building,
    ),
    roleOf(
      'implementer',
      'Implementer',
      'Implements a scoped change following the repository architecture, documentation and verification rules.',
      building,
    ),
    roleOf(
      'reviewer',
      'Reviewer',
      'Independent, evidence-based review of a scoped change, preferably by another provider than the author.',
      thinking,
      {
        sessionPolicy: 'own',
        providers: [thinking.codex, thinking.claude, thinking.antigravity],
      },
    ),
    roleOf(
      'solution-designer',
      'Solution designer',
      'Designs the solution of a decided Specification against the existing architecture.',
      thinking,
      {
        profile: undefined,
        instructions:
          'Reconcile the Specification with the architecture documents, record every decision with its alternatives and leave open questions explicit instead of guessing.',
      },
    ),
    roleOf(
      'spec-writer',
      'Spec writer',
      'Gathers requirements with the owner and writes a bounded, decision-complete Specification.',
      thinking,
    ),
    roleOf(
      'task-planner',
      'Task planner',
      'Breaks a designed solution into cohesive, dependency-complete Tasks, each with its own task type.',
      thinking,
    ),
  ],
  problems: [],
  problemsTruncated: false,
};

const implementer = { id: 'implementer', title: 'Implementer' };

/** A workflow of a careful team: ten steps, each with a purpose of a few sentences. */
export const longWorkflow = workflow({
  id: 'task-regulated-change',
  title: 'Task under change control',
  description:
    'For changes that an auditor may ask about: the plan and the risk are agreed before the code, and the owner releases the result.',
  subject: 'task',
  steps: [
    agentStep(
      'context',
      'Collect the context',
      { id: 'task-planner', title: 'Task planner' },
      'The modules, contracts and earlier decisions the change touches are listed with links. Anything the Task takes for granted but the repository does not confirm is written down as an open question, not as a fact.',
    ),
    agentStep(
      'plan',
      'Plan the change',
      { id: 'solution-designer', title: 'Solution designer' },
      'The order of the work, the files that will change and the tests that will prove it. The plan names what is left alone on purpose and what would make it wrong, so a reviewer can disagree with it before any code exists.',
    ),
    {
      id: 'risk',
      title: 'Approve the plan and the risk',
      purpose:
        'The owner confirms that the plan answers the Task and accepts its risk. A plan that needs a migration also needs a way back that somebody has tried.',
      kind: 'work',
      executors: ['human'],
    },
    agentStep(
      'tests',
      'Write the failing tests',
      implementer,
      'Tests that fail for the reason the Task describes and for no other. They use the public behaviour of the module, so a different implementation of the same behaviour would pass them too.',
    ),
    agentStep(
      'implement',
      'Implement the change and keep the documentation of every changed contract current',
      implementer,
      'The change works and stays within the scope of the Task. Documentation of a changed contract is part of the change. Problems found on the way are reported, not fixed on the side.',
    ),
    {
      id: 'security',
      title: 'Security check',
      purpose:
        'New input is validated at the boundary, no secret reaches a log, and permissions are checked on the server. Findings say how the problem can be used, not only where it is.',
      kind: 'work',
      executors: ['agent'],
    },
    agentStep(
      'review',
      'Independent review',
      reviewer,
      'Somebody who did not write the change confirms that it is correct, in scope and within the rules of the repository. Every finding has evidence, and one that blocks says what would settle it.',
    ),
    agentStep(
      'fixes',
      'Answer the findings',
      implementer,
      'Each finding is fixed or disputed with a reason. A fix that grows beyond the finding goes back to the plan.',
    ),
    {
      id: 'follow-up',
      title: 'Waiting for follow-up Tasks',
      purpose: 'Tasks split off during the review are finished or moved to a later release.',
      kind: 'wait-for-tasks',
      executors: [],
    },
    {
      id: 'release',
      title: 'Release',
      purpose:
        'The owner compares the result with the approved plan, records the decision and releases the change. The evidence of the earlier steps stays with the Task.',
      kind: 'work',
      executors: ['human'],
    },
  ],
});

/** One type of Specification and its document; no workflow, so no roles and no types of Tasks. */
export const minimalDefinitions: Definitions = {
  status: 'available',
  workflows: [],
  specificationTypes: [
    specificationType({
      id: 'minimal',
      title: 'Minimal',
      description: 'A single overview document.',
      useWhen: 'The work is small or exploratory.',
      documents: [overviewDocument],
    }),
  ],
  taskTypes: [],
  documentTypes: repositoryDefinitions.documentTypes.filter(({ id }) => id === 'overview'),
  agentRoles: [],
  problems: [],
  problemsTruncated: false,
};

/**
 * The repository's definitions after a careless change: the reviewer role cannot be read, though
 * workflows name it; a workflow works but has an unclear result; a type of Specification names a
 * workflow that is not there. A file with an error is only in the problems.
 */
export const brokenDefinitions: Definitions = {
  ...repositoryDefinitions,
  workflows: repositoryDefinitions.workflows.map((value) =>
    workflow({
      ...value,
      steps: value.steps.map((step) =>
        step.role?.id === 'reviewer' ? { ...step, role: { id: 'reviewer' } } : step,
      ),
    }),
  ),
  specificationTypes: repositoryDefinitions.specificationTypes.map((value) =>
    value.id === 'minimal'
      ? specificationType({ ...value, workflow: 'specification-small' })
      : value,
  ),
  taskTypes: repositoryDefinitions.taskTypes.filter(({ id }) => id !== 'ui-implementation'),
  agentRoles: repositoryDefinitions.agentRoles.filter(({ id }) => id !== 'reviewer'),
  problems: [
    {
      source: 'agent-archetype/reviewer.yaml',
      kind: 'agent-archetype',
      code: 'schema-invalid',
      severity: 'error',
      message: 'Expected "claude", "codex" or "antigravity", found "claud".',
      location: '/providers/1/provider',
    },
    {
      source: 'task-type/ui-implementation.yaml',
      kind: 'task-type',
      code: 'reference-missing',
      severity: 'error',
      message: 'The workflow "task-frontend" is not defined.',
      location: '/workflow',
    },
    {
      source: 'workflow/specification-small.yaml',
      kind: 'workflow',
      code: 'yaml-invalid',
      severity: 'error',
      message: 'Nested mappings are not allowed in compact mappings at line 12, column 14.',
    },
    {
      source: 'workflow/task-standard.yaml',
      kind: 'workflow',
      code: 'verdict-unclear',
      severity: 'warning',
      message:
        'Step "review": only `verdict: returns` is declared (changes), so open blocking findings hold no result back. Add `verdict: passes` to the result that passes the work.',
      location: '/steps/1/transitions',
    },
  ],
  problemsTruncated: false,
};
