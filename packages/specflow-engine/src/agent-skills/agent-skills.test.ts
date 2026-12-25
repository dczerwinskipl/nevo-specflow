import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { definitionOfSkill, inspectGeneratedSkill, readAgentDefinitions } from './inspect';
import type { ContentMode, LoadedAgent } from './model';
import { renderSkill } from './render';
import { skillSections } from './sections';

const SKILL = '.agents/skills/nevo-agents-writer/SKILL.md';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'specflow-agent-skills-'));
  write('.nevo/agents/instructions/role.md', 'Write clearly.\n');
  write('.nevo/agents/instructions/git.md', 'Commit small.\n');
  write('.nevo/agents/definitions/writer.yaml', definition('writer'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text, 'utf8');
}

function moveBehindLink(folder: string): void {
  renameSync(join(root, folder), join(root, 'elsewhere'));
  symlinkSync(join(root, 'elsewhere'), join(root, folder), 'junction');
}

const definition = (id: string, required = '[]') => `
version: 1
id: nevo-agents:${id}
name: ${id}
description: Works.
selection: { modes: [explicit] }
knowledge: { required: ${required} }
instructions:
  - { id: git, title: Git, source: ../instructions/git.md, required: true, applies: { when: committing }, delivery: auto }
  - { id: linked, title: Linked, source: ../instructions/git.md, required: false, applies: always, delivery: reference }
  - { id: role, title: Role, source: ../instructions/role.md, required: true, applies: always, delivery: inline }
`;

function writer(): LoadedAgent {
  const read = definitionOfSkill(readAgentDefinitions(root), SKILL);
  if (!read || !('agent' in read)) {
    throw new Error('The writer definition did not load');
  }

  return read.agent;
}

const built = (mode: ContentMode) => renderSkill(root, writer(), join(root, SKILL), mode).content;

const problems = () =>
  readAgentDefinitions(root).map((read) => ('problem' in read ? read.problem : undefined));

describe('inspectGeneratedSkill', () => {
  const inspect = (content?: string) => {
    const { state, instructions } = inspectGeneratedSkill(root, writer(), SKILL, content);

    return [state, ...instructions.map(({ instruction, delivery }) => [instruction.id, delivery])];
  };

  it('knows a current skill of either content mode, also with Windows line ends', () => {
    const embedded = ['current', ['git', 'inline'], ['role', 'inline'], ['linked', 'reference']];

    expect(inspect(built('embed'))).toEqual(embedded);
    expect(inspect(built('embed').replaceAll('\n', '\r\n'))).toEqual(embedded);
    expect(inspect(built('reference'))).toEqual([
      'current',
      ['role', 'inline'],
      ['linked', 'reference'],
      ['git', 'reference'],
    ]);
  });

  it('tells a skill older than its instructions from one edited by hand', () => {
    const [embedded, referenced] = [built('embed'), built('reference')];
    write('.nevo/agents/instructions/role.md', 'Write briefly.\n');

    expect(inspect(embedded)[0]).toBe('outdated');
    expect(inspect(referenced)).toContainEqual(['git', 'reference']);
    expect(inspect(referenced)[0]).toBe('outdated');
    expect(inspect(embedded.replace('clearly', 'well'))[0]).toBe('edited');
    expect(inspect('# Written instead\n')[0]).toBe('edited');
  });

  it('gives the instructions of a skill without a file, and no state', () => {
    expect(inspect()).toEqual([
      undefined,
      ['git', 'inline'],
      ['role', 'inline'],
      ['linked', 'reference'],
    ]);
  });
});

describe('readAgentDefinitions', () => {
  it('reads the other definitions when one is invalid, and leads its skill to it', () => {
    write(
      '.nevo/agents/definitions/broken.yaml',
      definition('editor').replace('role.md', 'gone.md'),
    );
    write('.nevo/agents/definitions/unparsed.yaml', 'id: [\n');

    const read = readAgentDefinitions(root);

    expect(read.map(({ skillName }) => skillName)).toEqual([
      'nevo-agents-editor',
      'nevo-agents-unparsed',
      'nevo-agents-writer',
    ]);
    expect(problems()).toEqual([
      ".nevo/agents/definitions/broken.yaml: cannot read instruction source '../instructions/gone.md'",
      expect.not.stringContaining('\n'),
      undefined,
    ]);
    expect(definitionOfSkill(read, '.claude/skills/nevo-agents-editor/SKILL.md')).toBe(read[0]);
    expect(definitionOfSkill(read, 'docs/nevo-agents-editor/SKILL.md')).toBeUndefined();
  });

  it('gives the required documents from the index, and refuses an unknown one', () => {
    const doc = { id: 'guide', title: 'Guide', status: 'current', file: 'docs/guide.md' };
    write('.nevo/agents/definitions/writer.yaml', definition('writer', '[guide]'));
    expect(problems()).toEqual([
      expect.stringMatching(/^cannot read docs\/index\.generated\.json; run/u),
    ]);

    write('docs/index.generated.json', JSON.stringify({ docs: [doc] }));
    expect(readAgentDefinitions(root)).toMatchObject([
      { documents: [{ id: 'guide', title: 'Guide', file: 'docs/guide.md' }] },
    ]);

    write('docs/index.generated.json', JSON.stringify({ docs: [] }));
    expect(problems()).toEqual([expect.stringContaining("unknown document id 'guide'")]);
  });

  it('refuses both definitions of one id, and has none without the folder', () => {
    write('.nevo/agents/definitions/copy.yaml', definition('writer'));
    const duplicate = "duplicate agent id 'nevo-agents:writer'";
    expect(problems()).toEqual([duplicate, duplicate]);

    rmSync(join(root, '.nevo'), { recursive: true });
    expect(readAgentDefinitions(root)).toEqual([]);
  });

  it.each(['a-copy', 'z-copy'])('prefers the valid definition to a broken %s of it', (name) => {
    write(
      `.nevo/agents/definitions/${name}.yaml`,
      definition('writer').replace('role.md', 'gone.md'),
    );

    expect(writer().id).toBe('nevo-agents:writer');
  });

  it.each(['.nevo', '.nevo/agents', '.nevo/agents/definitions'])(
    'reads nothing through a link in the place of %s',
    (folder) => {
      moveBehindLink(folder);

      const read = readAgentDefinitions(root);

      expect(read).toEqual([
        {
          file: '.nevo/agents/definitions',
          problem: `${folder} is a link, and links are not followed`,
        },
      ]);
      expect(definitionOfSkill(read, SKILL)).toBe(read[0]);
      expect(definitionOfSkill(read, 'skills/review.md')).toBeUndefined();
      expect(definitionOfSkill(read, '.agents/skills/nevo-specflow/SKILL.md')).toBeUndefined();
    },
  );

  it('does not read a linked definition, nor the documentation index behind a link', () => {
    // A junction needs no privilege on Windows; like a link to a file it is a link to lstat.
    symlinkSync(
      join(root, '.nevo/agents/instructions'),
      join(root, '.nevo/agents/definitions/linked.yaml'),
      'junction',
    );
    expect(readAgentDefinitions(root)[0]).toEqual({
      file: '.nevo/agents/definitions/linked.yaml',
      skillName: 'nevo-agents-linked',
      problem: '.nevo/agents/definitions/linked.yaml is a link, and links are not followed',
    });
    rmSync(join(root, '.nevo/agents/definitions/linked.yaml'));

    write('.nevo/agents/definitions/writer.yaml', definition('writer', '[guide]'));
    write('docs/index.generated.json', JSON.stringify({ docs: [] }));
    moveBehindLink('docs');
    expect(problems()).toEqual(['docs is a link, and links are not followed']);

    write('.nevo/config.yaml', 'docs: { root: ../other }\n');
    expect(problems()).toEqual(['docs.root leaves the project folder']);
  });

  it('says so when the folder is a file', () => {
    rmSync(join(root, '.nevo/agents/definitions'), { recursive: true });
    write('.nevo/agents/definitions', 'text');

    expect(readAgentDefinitions(root)).toEqual([
      {
        file: '.nevo/agents/definitions',
        problem: '.nevo/agents/definitions is not a folder',
      },
    ]);
  });
});

it('splits a hand-written skill at its headings of the first two levels', () => {
  const skill = [
    '---',
    'name: review',
    '---',
    'Read first.',
    '# Review',
    '## What to check ##',
    'Text.',
    '### Detail',
    '```bash',
    '# not a heading',
    '```',
    '##',
    'Last.',
  ].join('\r\n');

  expect(skillSections(skill)).toEqual([
    { text: 'Read first.' },
    { title: 'Review', text: '' },
    { title: 'What to check', text: 'Text.\n### Detail\n```bash\n# not a heading\n```' },
    { text: 'Last.' },
  ]);
  expect(skillSections('')).toEqual([]);
});
