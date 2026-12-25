import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';

const closed = { additionalProperties: false } as const;
const text = () => Type.String({ minLength: 1 });

/** Who else uses an instruction: an agent role, or an agent profile that no role works by. */
export const AgentInstructionUserSchema = Type.Object(
  { kind: closedUnion(['role', 'profile'] as const), id: text(), title: text() },
  closed,
);
export type AgentInstructionUser = Static<typeof AgentInstructionUserSchema>;

export const AgentSkillPartSchema = Type.Object(
  {
    /** Unique within the skill. */
    id: text(),
    title: text(),
    description: Type.Optional(text()),
    /** The condition in the words of the definition; absent when the instruction always applies. */
    appliesWhen: Type.Optional(text()),
    /** `false`: the agent may skip it, also when it applies. */
    required: Type.Boolean(),
    /** The file to edit, relative to the project folder. */
    file: text(),
    /**
     * The instruction as its file is now, in Markdown, which is not what an outdated or an edited
     * skill says. Absent when Settings does not show the file (a link, an excluded file, ...).
     */
    text: Type.Optional(Type.String()),
    /** Whether the skill holds the text or only a link to the file. */
    delivery: closedUnion(['text', 'link'] as const),
    /** Without this role. Definitions with an error are not counted. */
    usedBy: Type.Array(AgentInstructionUserSchema),
  },
  closed,
);
export type AgentSkillPart = Static<typeof AgentSkillPartSchema>;

/** A document of the project the agent must read before it works. */
export const AgentSkillDocumentSchema = Type.Object(
  {
    id: text(),
    title: text(),
    /** Relative to the project folder. */
    file: text(),
  },
  closed,
);
export type AgentSkillDocument = Static<typeof AgentSkillDocumentSchema>;

/**
 * Why the file of a skill is not usable. An agent cannot work by it: `link`, `not-a-file`,
 * `letter-case` (the role spells the path in another letter case than the file has, which a
 * case-sensitive system does not find). Only Settings does not show it: `excluded`, `not-markdown`,
 * `too-large` (over 1 MiB). `unreadable`: the operating system refused the read.
 */
export const AGENT_SKILL_FILE_PROBLEMS = [
  'link',
  'not-a-file',
  'letter-case',
  'excluded',
  'not-markdown',
  'too-large',
  'unreadable',
] as const;
export type AgentSkillFileProblem = (typeof AGENT_SKILL_FILE_PROBLEMS)[number];

export const AgentSkillFileSchema = Type.Union([
  Type.Object({ status: Type.Literal('available') }, closed),
  Type.Object({ status: Type.Literal('missing') }, closed),
  Type.Object(
    { status: Type.Literal('unusable'), reason: closedUnion(AGENT_SKILL_FILE_PROBLEMS) },
    closed,
  ),
]);
export type AgentSkillFile = Static<typeof AgentSkillFileSchema>;

/** One chapter of a skill that no definition describes: a heading of the first or the second level. */
export const AgentSkillSectionSchema = Type.Object(
  {
    /** Absent for the text before the first heading. */
    title: Type.Optional(text()),
    /** The Markdown under the heading; empty when the next chapter follows at once. */
    text: Type.String(),
  },
  closed,
);
export type AgentSkillSection = Static<typeof AgentSkillSectionSchema>;

const sections = Type.Array(AgentSkillSectionSchema);

/** The file of `.nevo/agents/definitions` a skill is built from. */
export const AgentSkillDefinitionSchema = Type.Union([
  Type.Object(
    {
      status: Type.Literal('available'),
      /** Relative to the project folder. */
      file: text(),
      /** In the order of the skill. */
      parts: Type.Array(AgentSkillPartSchema),
      documents: Type.Array(AgentSkillDocumentSchema),
    },
    closed,
  ),
  /** The definition, one of its instructions or a document it requires has an error. */
  Type.Object(
    {
      status: Type.Literal('invalid'),
      /** The file, or the folder `.nevo/agents/definitions` when it cannot be read. */
      file: text(),
      /**
       * Technical, in English: the message `nevo-specflow agents build` stops with, or why Settings
       * does not read the file (it follows no link, the build does).
       */
      message: text(),
    },
    closed,
  ),
  /** The skill SpecFlow ships and installs itself (`nevo-specflow`): nobody defines it here. */
  Type.Object({ status: Type.Literal('built-in'), sections }, closed),
  /** SpecFlow wrote the skill, and no definition builds it any more. */
  Type.Object({ status: Type.Literal('missing') }, closed),
]);
export type AgentSkillDefinition = Static<typeof AgentSkillDefinitionSchema>;

/** The skill a role works by: the file its `profile` names. */
export const AgentRoleSkillSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('generated'),
      /** Relative to the project folder. */
      path: text(),
      file: AgentSkillFileSchema,
      /**
       * Whether the file is what `nevo-specflow agents build` writes now: `current`; `outdated` (it
       * would write something else: the instructions changed after the last build); `edited` (changed
       * by hand after a build, which keeps such a file). Absent when it cannot be told: the file is
       * not available, or it was not edited and has no valid definition.
       */
      state: Type.Optional(closedUnion(['current', 'outdated', 'edited'] as const)),
      definition: AgentSkillDefinitionSchema,
    },
    closed,
  ),
  Type.Object(
    {
      kind: Type.Literal('manual'),
      path: text(),
      file: Type.Object({ status: Type.Literal('available') }, closed),
      sections,
    },
    closed,
  ),
  /** There is no text to tell from: the file is not available and no definition builds it. */
  Type.Object({ kind: Type.Literal('unknown'), path: text(), file: AgentSkillFileSchema }, closed),
]);
export type AgentRoleSkill = Static<typeof AgentRoleSkillSchema>;

/**
 * `GET /api/settings/agent-roles/{roleId}/instructions`: what an agent in a role is told to follow,
 * in the main project folder now. An agent works in the folder of its Specification, whose branch can
 * have another version. The shared instructions are `execution.agentInstructions` of the settings.
 */
export const AgentRoleInstructionsSchema = Type.Object(
  {
    roleId: text(),
    /** Written in the file of the role itself. */
    instructions: Type.Optional(text()),
    /** Absent: the role names no `profile`. */
    skill: Type.Optional(AgentRoleSkillSchema),
  },
  closed,
);
export type AgentRoleInstructions = Static<typeof AgentRoleInstructionsSchema>;

/** `404`: no valid role has this id. */
export const AgentRoleNotFoundErrorSchema = Type.Object(
  {
    error: Type.Literal('SETTINGS_AGENT_ROLE_NOT_FOUND'),
    code: Type.Literal('SETTINGS_AGENT_ROLE_NOT_FOUND'),
  },
  closed,
);
export type AgentRoleNotFoundError = Static<typeof AgentRoleNotFoundErrorSchema>;
