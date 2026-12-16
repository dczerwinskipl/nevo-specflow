import type { RenderedFile } from './model';
import { stampGeneratedSkill } from './render';

export const PORTABLE_SKILL_NAME = 'nevo-specflow';

const PORTABLE_SKILL_DESCRIPTION =
  'Work with Nevo SpecFlow Specifications, Tasks, documents, notes, and workflows through the nevo-specflow CLI outside managed Runtime sessions.';

const PORTABLE_SKILL_SECTIONS: readonly string[] = [
  `# Nevo SpecFlow CLI Skill

Use this skill when working with Nevo SpecFlow from a terminal, editor, or external agent session outside a managed SpecFlow Runtime step.

If \`NEVO_AGENT_CAPABILITY\` is set in your environment, you are inside a managed Runtime Turn: follow the Turn brief and \`nevo-specflow notes --help\` instead of running owner-only commands.`,

  `## 1. Identify the project and subject first

Before changing any Specification, Task, or document, inspect the current state:

\`\`\`bash
nevo-specflow project inspect
nevo-specflow specs list
nevo-specflow tasks list <spec-id>
\`\`\`

Do not guess Specification or Task IDs. If the repository uses SpecFlow documentation, query it with:

\`\`\`bash
nevo-specflow docs find <terms...>
nevo-specflow docs search "<question>"
nevo-specflow docs get <doc-id...>
\`\`\``,

  `## 2. Inspect before acting

Read the current documents, workflow actions, step context, and open notes before making changes:

\`\`\`bash
nevo-specflow specs documents list <spec-id>
nevo-specflow specs documents read <spec-id> <doc-id>
nevo-specflow workflow actions <spec-id> [--task <task-id>]
nevo-specflow workflow context <spec-id> [--task <task-id>]
nevo-specflow notes list <spec-id> --status open
\`\`\``,

  `## 3. Change documents, Tasks, and notes through the CLI

Always use \`nevo-specflow\` commands instead of editing SpecFlow metadata files or \`.execution/\` state directly:

- **Documents:** \`nevo-specflow specs documents add|save|classify|accept-initial <spec-id> ...\`
- **Tasks:** \`nevo-specflow tasks create|edit|remove <spec-id> ...\` and \`--task <task-id>\` for Task documents
- **Agent notes:** \`nevo-specflow notes add <spec-id> ...\` and \`notes resolve|reject|reopen|edit|escalate <spec-id> <note-id> ...\`

Run \`nevo-specflow <command> --help\` for exact flags and \`--stdin\` / file input options.`,

  `## 4. Workflow transitions and local owner attribution

Outside a managed Runtime session, \`nevo-specflow\` runs as the local repository owner (\`local:<os-user>\`).

- Do **not** run \`nevo-specflow specs create\`, \`workflow start\`, \`workflow finish\`, or \`workflow confirm\` on your own initiative unless the user explicitly asked you to start, finish, or advance that step.
- When you do run a workflow command at the user's explicit request, state clearly in your response which command ran and that it was recorded under the local owner (\`local:<os-user>\`).`,
];

export function renderPortableSkillSource(): string {
  const frontmatter = [
    '---',
    `name: ${PORTABLE_SKILL_NAME}`,
    `description: ${JSON.stringify(PORTABLE_SKILL_DESCRIPTION)}`,
    '---',
  ].join('\n');

  return stampGeneratedSkill(frontmatter, PORTABLE_SKILL_SECTIONS);
}

export function renderPortableSkillFile(outputPath: string): RenderedFile {
  return { path: outputPath, content: renderPortableSkillSource() };
}
