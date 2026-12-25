export type Provider = 'claude' | 'codex' | 'antigravity';

/** The folder each agent program reads its skills from, relative to the project folder. */
export const PROVIDER_ROOTS: Record<Provider, string> = {
  claude: '.claude/skills',
  codex: '.agents/skills',
  antigravity: '.agents/skills',
};

/** The skill SpecFlow ships for work outside its Sessions; `agents skill install` writes it. */
export const PORTABLE_SKILL_NAME = 'nevo-specflow';

/** What a build does with an instruction whose delivery is `auto`: its text, or a link to it. */
export type ContentMode = 'embed' | 'reference';
export type Delivery = 'inline' | 'reference' | 'auto';
export type SelectionMode = 'explicit' | 'automatic';

export interface ConditionalApplies {
  readonly when: string;
}

export type Applies = 'always' | ConditionalApplies;

export interface AgentInstruction {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly source: string;
  readonly required: boolean;
  readonly applies: Applies;
  readonly delivery: Delivery;
}

export interface AgentKnowledge {
  readonly required: readonly string[];
}

export interface AgentSelection {
  readonly modes: readonly SelectionMode[];
}

export interface AgentDefinition {
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly selection: AgentSelection;
  readonly knowledge: AgentKnowledge;
  readonly file: string;
  readonly instructions: readonly AgentInstruction[];
}

export interface LoadedInstruction extends AgentInstruction {
  readonly absoluteSource: string;
  readonly content: string;
}

export interface LoadedAgent extends Omit<AgentDefinition, 'instructions'> {
  readonly instructions: readonly LoadedInstruction[];
}

export interface RenderedFile {
  readonly path: string;
  readonly content: string;
}
