import type {
  AgentInstructionUser,
  AgentRoleInstructions,
  AgentRoleSettings,
  AgentRoleSkill,
  AgentSkillPart,
  Settings,
} from '@nevo/specflow-contracts/settings';
import type { WorkspaceFileContent } from '@nevo/specflow-contracts/workspaces';
import { ApiError } from '../../api';
import { agentRole } from './settingsDefinitions.stories-support';

const reviewerSkill = '.agents/skills/nevo-agents-reviewer/SKILL.md';
const reviewSkill = '.claude/skills/code-review/SKILL.md';
const instruction = (name: string) => `.nevo/agents/instructions/${name}.md`;

const testing = `Before choosing a verification strategy, query the documentation for the implementation area together with \`testing\`, for example \`pnpm docs:find react testing\`.

Prefer tests that prove the changed behavior at the narrowest stable boundary. Do not replace missing targeted coverage with a green broad suite when the defect can be tested directly.

## On a Windows or macOS host

- Run only fast unit tests and the single test case you are working on (\`vitest run <file> -t "<name>"\`), plus typecheck and lint.
- Never run whole package suites. Run them on Linux with \`tools/dev/linux-test.sh\` when Docker is available.

The same rules for commits are in [Git workflow](git.md), and the reasons in [Testing](../../../docs/engineering/shared/testing.md). The runner is [Vitest](https://vitest.dev), set up in [the package](../../../packages/specflow-ui/vite.config.ts).
`;

const texts: Readonly<Record<string, string>> = {
  [instruction('reviewer')]:
    `Review the requested scope independently. Start from the intended contract and repository rules, then compare them with the actual change and verification evidence.

Prioritize correctness, violated invariants, missing edge cases, recovery behavior and security boundaries. Distinguish blocking findings from optional improvements.
`,
  [instruction('implementation-scope-and-complexity')]:
    `Use the smallest coherent change that satisfies the requested behavior. Do not add options, layers or abstractions for needs nobody has.
`,
  [instruction('repository-knowledge')]:
    `Load the documents a change depends on by their exact IDs before you form an opinion:

\`\`\`bash
nevo-specflow docs get architecture.principles.normative-language engineering.shared.testing
\`\`\`
`,
  [instruction('visual-layout-check')]:
    `Open every render you judge and measure what you claim about it.\n`,
  [instruction('git')]:
    `Before performing Git work, query the repository documentation for the Git activities involved, for example \`pnpm docs:find git branch commit pull-request\`, and follow the applicable current documents.

Do not assume branch naming, commit format or merge strategy from general convention when the repository documents them explicitly.
`,
  [instruction('testing')]: testing,
  [instruction('module-ownership')]:
    `Code belongs to the feature that owns the behavior. Shared code has more than one real user.\n`,
  '.nevo/agent-instructions.md': `# Repository instructions

Read this file at the start of every step. It adds the rules of this repository to the instructions of your role.

## Documentation

Find the documents of the area you change before you change it. [Normative language](../docs/architecture/principles/normative-language.md) explains which of them bind you.

## Checks

| Change | Check |
| --- | --- |
| TypeScript | \`pnpm typecheck\` and the tests of the changed module |
| Documentation | \`pnpm docs:check\` |
`,
  'AGENTS.md': `# Repository agent instructions

This repository uses Nevo SpecFlow agent profiles and structured project documentation.

Before working, read [\`.nevo/agent-instructions.md\`](.nevo/agent-instructions.md).
Generated provider skills are projections of canonical definitions under \`.nevo/agents/\`; do not edit generated skills directly.
`,
  'docs/architecture/principles/normative-language.md': `# Normative language and document authority

"Must" binds, "should" binds unless there is a written reason, "may" is a permission.
`,
  'docs/engineering/shared/testing.md': `# Testing\n\nA test names the behavior it protects and fails when that behavior breaks.\n`,
};

const users = (...titles: string[]): AgentInstructionUser[] =>
  titles.map((title) => ({ kind: 'role', id: title.toLowerCase().replaceAll(' ', '-'), title }));

const part = (
  id: string,
  title: string,
  file: string,
  usedBy: AgentInstructionUser[],
  overrides: Partial<AgentSkillPart> = {},
): AgentSkillPart => ({
  id,
  title,
  file,
  text: texts[file] ?? '',
  required: true,
  delivery: 'text',
  usedBy,
  ...overrides,
});

const implementers = users('UI implementer', 'Implementer');
/** In the order of the skill, where a conditional instruction stands before one that always applies. */
const parts = [
  part('role', 'Reviewer role', instruction('reviewer'), []),
  part(
    'scope-and-complexity',
    'Implementation scope and complexity discipline',
    instruction('implementation-scope-and-complexity'),
    implementers,
  ),
  part(
    'visual-layout-check',
    'Visual layout check',
    instruction('visual-layout-check'),
    users('UI implementer'),
    {
      appliesWhen: 'reviewing a rendered mock, product screen, screenshot or visual change',
    },
  ),
  part('repository-knowledge', 'Repository knowledge', instruction('repository-knowledge'), [
    ...implementers,
    ...users('Spec writer', 'Task planner'),
    { kind: 'profile', id: 'nevo-agents:ux-designer', title: 'UX Designer' },
  ]),
  part('git', 'Git workflow', instruction('git'), implementers, {
    appliesWhen: 'reviewing commits, branches, pull requests, or repository integration',
  }),
  part('testing', 'Testing', instruction('testing'), implementers, {
    appliesWhen: 'evaluating tests, verification evidence, regressions, or coverage',
  }),
  part('module-ownership', 'Module ownership', instruction('module-ownership'), implementers, {
    appliesWhen:
      'adding, moving, modifying, or reviewing feature code, components, stores, API ports, or shared code',
  }),
];

const generated = {
  kind: 'generated',
  path: reviewerSkill,
  file: { status: 'available' },
  state: 'current',
  definition: {
    status: 'available',
    file: '.nevo/agents/definitions/reviewer.yaml',
    parts,
    documents: [
      {
        id: 'architecture.principles.normative-language',
        title: 'Normative language and document authority',
        file: 'docs/architecture/principles/normative-language.md',
      },
      {
        id: 'engineering.shared.testing',
        title: 'Testing',
        file: 'docs/engineering/shared/testing.md',
      },
    ],
  },
} as const satisfies AgentRoleSkill;

const sections = [
  {
    title: 'Code review',
    text: 'Review only the changed files. Read the pull request description first, then the diff, then the tests.',
  },
  {
    title: 'What to check',
    text: '- The change does what the description says, and nothing else.\n- Every new branch of the code has a test that fails without the change.\n- No secrets, tokens or personal data in the code, the logs or the fixtures.',
  },
  {
    title: 'Database changes',
    text: 'Adding a column with a default, renaming a column and dropping an index each need a separate pull request.',
  },
  {
    title: 'API changes',
    text: 'Compare the change with [the API document](../../../docs/api.md). A removed or renamed field is a breaking change.',
  },
  {
    title: 'How to report',
    text: 'Report each problem with the file, the line and what goes wrong for the user.\n\n| Level | Meaning |\n| --- | --- |\n| Blocking | The change breaks something or loses data. |\n| Note | A question or a suggestion. |',
  },
];

const builtInSections = [
  {
    title: 'Nevo SpecFlow',
    text: 'Use the `nevo-specflow` command to read and change Specifications outside a Session.',
  },
  { title: 'Documents', text: 'Read the documents of a Specification before you change them.' },
];

/** What the skill of the reviewer is like. */
export const reviewerSkills = {
  current: generated,
  outdated: { ...generated, state: 'outdated' },
  edited: { ...generated, state: 'edited' },
  /** It holds links to two instructions; Settings hides the file of one, and the agent may skip it. */
  links: {
    ...generated,
    definition: {
      ...generated.definition,
      parts: parts.map(({ text, ...value }) =>
        value.id === 'git'
          ? { ...value, delivery: 'link', required: false }
          : { ...value, text, delivery: value.id === 'testing' ? 'link' : 'text' },
      ),
    },
  },
  manual: { kind: 'manual', path: reviewSkill, file: { status: 'available' }, sections },
  'missing-generated': {
    kind: 'generated',
    path: reviewerSkill,
    file: { status: 'missing' },
    definition: generated.definition,
  },
  missing: { kind: 'unknown', path: reviewSkill, file: { status: 'missing' } },
  folder: {
    kind: 'unknown',
    path: '.claude/skills/code-review',
    file: { status: 'unusable', reason: 'not-a-file' },
  },
  /** An agent works by it; only Settings does not show it. */
  'too-large': {
    kind: 'unknown',
    path: reviewSkill,
    file: { status: 'unusable', reason: 'too-large' },
  },
  'invalid-definition': {
    kind: 'generated',
    path: reviewerSkill,
    file: { status: 'available' },
    definition: {
      status: 'invalid',
      file: '.nevo/agents/definitions/reviewer.yaml',
      message:
        ".nevo/agents/definitions/reviewer.yaml: cannot read instruction source '../instructions/testing.md'",
    },
  },
  /** The folder is no file to open. */
  'unreadable-definitions': {
    kind: 'generated',
    path: reviewerSkill,
    file: { status: 'available' },
    definition: {
      status: 'invalid',
      file: '.nevo/agents/definitions',
      message: '.nevo/agents/definitions is a link, and links are not followed',
    },
  },
  'built-in': {
    kind: 'generated',
    path: '.agents/skills/nevo-specflow/SKILL.md',
    file: { status: 'available' },
    definition: { status: 'built-in', sections: builtInSections },
  },
  'removed-definition': {
    kind: 'generated',
    path: reviewerSkill,
    file: { status: 'available' },
    definition: { status: 'missing' },
  },
} as const satisfies Record<string, AgentRoleSkill>;

const problems: Partial<Record<keyof typeof reviewerSkills, AgentRoleSettings['skillProblem']>> = {
  missing: 'missing',
  'missing-generated': 'missing',
  folder: 'unusable',
  'invalid-definition': 'invalid-definition',
  'unreadable-definitions': 'invalid-definition',
};

/** `none`: the role names no skill and has no instructions of its own. */
export type ReviewerSkill = keyof typeof reviewerSkills | 'none';

/** The settings with the reviewer working by one of the skills. */
export function withReviewerSkill(settings: Settings, skill: ReviewerSkill): Settings {
  const { definitions } = settings;
  if (definitions.status === 'unavailable' || skill === 'current') {
    return settings;
  }

  return {
    ...settings,
    definitions: {
      ...definitions,
      agentRoles: definitions.agentRoles.map((role) => {
        if (role.id !== 'reviewer') {
          return role;
        }

        const { file: _file, yaml: _yaml, sessionPolicy, ...value } = role;
        const problem = skill === 'none' ? undefined : problems[skill];

        return {
          ...agentRole({
            ...value,
            sessionPolicy: sessionPolicy.declared ? sessionPolicy.value : undefined,
            profile: skill === 'none' ? undefined : reviewerSkills[skill].path,
          }),
          ...(problem ? { skillProblem: problem } : {}),
        };
      }),
    },
  };
}

/** What the Runtime answers for a role; those of the other roles are shorter. */
export function roleInstructionsOf(roleId: string, skill: ReviewerSkill): AgentRoleInstructions {
  if (roleId === 'reviewer') {
    return { roleId, ...(skill === 'none' ? {} : { skill: reviewerSkills[skill] }) };
  }

  return {
    roleId,
    skill: {
      ...generated,
      path: `.agents/skills/nevo-agents-${roleId}/SKILL.md`,
      definition: { ...generated.definition, parts: parts.slice(1, 5) },
    },
  };
}

const skillText = `---
name: nevo-agents-reviewer
description: "Performs independent, evidence-based review of scoped changes."
---

# Reviewer

${parts.map(({ title, text }) => `## ${title}\n\n${text ?? ''}`).join('\n')}`;

const files: Readonly<Record<string, string>> = {
  ...texts,
  [reviewerSkill]: skillText,
  [reviewSkill]: sections.map(({ title, text }) => `# ${title}\n\n${text}`).join('\n\n'),
};

/** A Markdown file of the project, or the refusal of one that is not there. */
export function projectFile(path: string): Promise<WorkspaceFileContent> {
  const text = files[path];

  return text === undefined
    ? Promise.reject(
        new ApiError({
          kind: 'not-found',
          operation: 'settings.file',
          outcome: 'not-applied',
          retryable: false,
          status: 404,
          code: 'WORKSPACE_FILE_NOT_FOUND',
        }),
      )
    : Promise.resolve({
        relativePath: path,
        name: path.slice(path.lastIndexOf('/') + 1),
        kind: 'text',
        mediaType: 'text/markdown',
        size: text.length,
        tooLarge: false,
        text,
      });
}
