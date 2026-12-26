import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { loadShippedExecutionEntities } from '@nevo/specflow-engine/demo';

import { antigravityModels } from '../../sessions/providers/antigravity/discovery';
import { claudeModels } from '../../sessions/providers/claude/discovery';
import { BRIEF_TEXT_BUDGET } from '../brief/text';
import { withOfferedModel } from './availability';

/*
 * What the provider CLIs listed on 2026-12-24, reduced to the fields read here. When a CLI no longer
 * offers a model a shipped role names, record the new answer and change the role with it.
 */

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Claude CLI 2.1.355, the `initialize` answer. */
const claude = claudeModels({
  models: [
    ['default', 'claude-opus-5-6', 'Default (recommended)'],
    ['opus', 'claude-opus-5-6', 'Opus'],
    ['fable', 'claude-fable-5-2', 'Fable'],
    ['sonnet', 'claude-sonnet-5-6', 'Sonnet'],
    ['haiku', 'claude-haiku-5-5', 'Haiku'],
  ].map(([value, resolvedModel, displayName]) => ({
    value,
    resolvedModel,
    displayName,
    supportsEffort: true,
    supportedEffortLevels: CLAUDE_EFFORTS,
  })),
});
/** The model list of the Codex service for client 0.180.0 (its first entry). */
const codex: ProviderDescriptor['models'] = [
  {
    modelId: 'gpt-6.3-astra',
    title: 'GPT-6.3-Astra',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
  },
];
/** Antigravity CLI 1.6.3, `agy models` (the rows of the family the roles name). */
const antigravity = antigravityModels(
  ['gemini-4-neon-high  Gemini 4 Neon (High)', 'gemini-4-neon-medium  Gemini 4 Neon (Medium)'].join(
    '\n',
  ),
);
const catalogues: Readonly<Record<string, ProviderDescriptor['models']>> = {
  claude,
  codex,
  antigravity,
};

interface Role {
  readonly id: string;
  readonly providers?: readonly {
    readonly provider: string;
    readonly model?: string;
    readonly effort?: string;
  }[];
}

async function rolesOf(folder: string): Promise<readonly Role[]> {
  const path = fileURLToPath(new URL(folder, import.meta.url));
  const files = (await readdir(path)).filter((file) => file.endsWith('.yaml'));

  return Promise.all(
    files.map(async (file) => parse(await readFile(`${path}/${file}`, 'utf8')) as Role),
  );
}

describe('the agents of the shipped roles', () => {
  it.each([
    ['shipped', '../../../../../specflow-engine/definitions/agent-archetype'],
    ["this repository's", '../../../../../../.nevo/definitions/agent-archetype'],
  ])(
    'are offered by the provider CLIs, with their effort (%s definitions)',
    async (_of, folder) => {
      const named = (await rolesOf(folder)).flatMap((role) =>
        (role.providers ?? []).map((agent) => ({ archetype: role.id, ...agent })),
      );
      expect(named.length).toBeGreaterThan(0);

      for (const { model = '', ...agent } of named) {
        const offered = catalogues[agent.provider];
        const judged = withOfferedModel(
          { kind: 'available', launch: { ...agent, model } },
          offered,
        );

        expect(judged, `${agent.archetype}: ${agent.provider} ${model}`).not.toHaveProperty(
          'modelRequired',
        );
        expect(
          offered?.find(({ modelId }) => modelId === judged.launch.model)?.efforts ?? [],
        ).toEqual(
          agent.effort === undefined ? expect.anything() : expect.arrayContaining([agent.effort]),
        );
        expect(judged.launch.effort).toBe(agent.effort);
      }
    },
  );
});

describe('the instructions of the shipped roles and steps', () => {
  it('fit into the brief, so no agent starts with a cut text', async () => {
    const { archetypes, workflows } = await loadShippedExecutionEntities();
    const texts = [
      ...archetypes.map(({ id, instructions }) => ({ of: id, text: instructions ?? '' })),
      ...workflows.flatMap((workflow) =>
        workflow.steps.map(({ id, instructions }) => ({
          of: `${workflow.id}/${id}`,
          text: instructions ?? '',
        })),
      ),
    ];

    expect(texts.filter(({ text }) => text !== '').map(({ of }) => of)).toEqual(
      expect.arrayContaining(['design-director', 'specification-new-product/look-review']),
    );
    expect(texts.filter(({ text }) => text.length > BRIEF_TEXT_BUDGET).map(({ of }) => of)).toEqual(
      [],
    );
  });
});
