import { Type, type Static } from 'typebox';

import { DefinitionProblemSchema } from '../documents/catalogue';
import { closedUnion } from '../documents/vocabulary';

const closed = { additionalProperties: false } as const;
const id = () => Type.String({ minLength: 1 });

/** The file a definition is kept in. `yaml` is rewritten from the parsed file, without comments. */
const definitionFile = {
  /** Relative to the project folder. */
  file: Type.String({ minLength: 1 }),
  yaml: Type.String(),
};

/** One step in the order of the file. What follows a step is not here: transitions are not shown. */
export const WorkflowStepSettingsSchema = Type.Object(
  {
    id: id(),
    title: Type.String({ minLength: 1 }),
    purpose: Type.Optional(Type.String()),
    /** `wait-for-tasks`: nobody works on it; it ends with the Specification's Tasks. */
    kind: closedUnion(['work', 'wait-for-tasks'] as const),
    /** Who may do it; empty for `wait-for-tasks`. */
    executors: Type.Array(closedUnion(['agent', 'human'] as const)),
    /** The agent role that does it, when an agent may; `title` is absent when no such role exists. */
    role: Type.Optional(
      Type.Object({ id: id(), title: Type.Optional(Type.String({ minLength: 1 })) }, closed),
    ),
  },
  closed,
);

export const WorkflowSettingsSchema = Type.Object(
  {
    id: id(),
    title: Type.String({ minLength: 1 }),
    description: Type.Optional(Type.String()),
    subject: closedUnion(['specification', 'task'] as const),
    steps: Type.Array(WorkflowStepSettingsSchema),
    ...definitionFile,
  },
  closed,
);

export const SpecificationTypeSettingsSchema = Type.Object(
  {
    id: id(),
    title: Type.String({ minLength: 1 }),
    description: Type.String(),
    useWhen: Type.String(),
    instructions: Type.Optional(Type.String()),
    /** The starting documents, in the order of the file. */
    documents: Type.Array(
      Type.Object(
        {
          id: id(),
          documentType: id(),
          title: Type.Optional(Type.String({ minLength: 1 })),
          filename: Type.String({ minLength: 1 }),
          selection: closedUnion(['always', 'preselected', 'optional'] as const),
          instructions: Type.Optional(Type.String()),
        },
        closed,
      ),
    ),
    /** Absent: its Specifications have no workflow. The id may name a workflow that is missing. */
    workflow: Type.Optional(id()),
    /** Absent: every type of Task. */
    taskTypes: Type.Optional(Type.Array(id())),
    ...definitionFile,
  },
  closed,
);

export const TaskTypeSettingsSchema = Type.Object(
  {
    id: id(),
    title: Type.String({ minLength: 1 }),
    description: Type.String(),
    useWhen: Type.String(),
    instructions: Type.Optional(Type.String()),
    workflow: id(),
    ...definitionFile,
  },
  closed,
);

export const DocumentTypeSettingsSchema = Type.Object(
  {
    id: id(),
    title: Type.String({ minLength: 1 }),
    description: Type.String(),
    useWhen: Type.String(),
    instructions: Type.String(),
    defaultFilename: Type.Optional(Type.String({ minLength: 1 })),
    icon: Type.Optional(Type.String({ minLength: 1 })),
    ...definitionFile,
  },
  closed,
);

export const AGENT_ROLE_SKILL_PROBLEMS = ['missing', 'unusable', 'invalid-definition'] as const;
export type AgentRoleSkillProblem = (typeof AGENT_ROLE_SKILL_PROBLEMS)[number];

export const AgentRoleSettingsSchema = Type.Object(
  {
    id: id(),
    title: Type.String({ minLength: 1 }),
    description: Type.String(),
    /** The skill file it works by, relative to the project folder. */
    profile: Type.Optional(Type.String({ minLength: 1 })),
    /**
     * What is wrong with that file, for a list of roles: nothing is there (`missing`), an agent cannot
     * work by what is there (`unusable`), or its definition has an error (`invalid-definition`), so it
     * cannot be built again. Absent: none of them, or it could not be checked. The cause, an outdated
     * skill and an edited one are in the instructions of the role.
     */
    skillProblem: Type.Optional(closedUnion(AGENT_ROLE_SKILL_PROBLEMS)),
    instructions: Type.Optional(Type.String()),
    /** Absent: no agent is preferred. */
    preferredProvider: Type.Optional(id()),
    /**
     * The agents of the role, in the order of the file. An absent `model` is chosen when a step
     * starts; an absent `effort` is the program's own default. Neither is a value SpecFlow sets.
     */
    providers: Type.Array(
      Type.Object(
        {
          provider: id(),
          model: Type.Optional(Type.String({ minLength: 1 })),
          effort: Type.Optional(Type.String({ minLength: 1 })),
          /** Tools the agent may use without asking. */
          allowedTools: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
        },
        closed,
      ),
    ),
    /** `any` is also the default when the file sets none; `declared` tells the two apart. */
    sessionPolicy: Type.Object(
      { value: closedUnion(['any', 'own', 'fresh'] as const), declared: Type.Boolean() },
      closed,
    ),
    ...definitionFile,
  },
  closed,
);

/** `.nevo/definitions`, read on every request. Files with errors are only in `problems`. */
export const DefinitionSettingsSchema = Type.Union([
  Type.Object(
    {
      status: Type.Literal('available'),
      workflows: Type.Array(WorkflowSettingsSchema),
      specificationTypes: Type.Array(SpecificationTypeSettingsSchema),
      taskTypes: Type.Array(TaskTypeSettingsSchema),
      documentTypes: Type.Array(DocumentTypeSettingsSchema),
      agentRoles: Type.Array(AgentRoleSettingsSchema),
      problems: Type.Array(DefinitionProblemSchema),
      problemsTruncated: Type.Boolean(),
    },
    closed,
  ),
  Type.Object({ status: Type.Literal('unavailable') }, closed),
]);

export type WorkflowStepSettings = Static<typeof WorkflowStepSettingsSchema>;
export type WorkflowSettings = Static<typeof WorkflowSettingsSchema>;
export type SpecificationTypeSettings = Static<typeof SpecificationTypeSettingsSchema>;
export type TaskTypeSettings = Static<typeof TaskTypeSettingsSchema>;
export type DocumentTypeSettings = Static<typeof DocumentTypeSettingsSchema>;
export type AgentRoleSettings = Static<typeof AgentRoleSettingsSchema>;
export type DefinitionSettings = Static<typeof DefinitionSettingsSchema>;
