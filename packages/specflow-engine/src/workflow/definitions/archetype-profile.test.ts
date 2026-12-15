import { describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';

const archetype = (profile: string) => `kind: agent-archetype
schemaVersion: 1
id: reviewer
title: Reviewer
description: Reviews.
profile: ${JSON.stringify(profile)}
providers:
  - provider: claude
`;

const load = (profile: string) =>
  loadDefinitions(
    new MemoryDefinitionSource({ 'agent-archetype/reviewer.yaml': archetype(profile) }),
    createDefaultDefinitionRegistry(),
  );

describe('the profile of an agent archetype, when definitions load', () => {
  it('loads a path from the repository root', async () => {
    const result = await load('.agents/skills/reviewer/SKILL.md');

    expect(result.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  });

  it.each([
    ['an absolute path', '/etc/profile.md', 'absolute path'],
    ['a drive path', 'C:/profiles/reviewer.md', 'absolute path'],
    ['a path that leaves the repository', '../other/reviewer.md', '".." segment'],
    ['a dot segment', 'profiles/./reviewer.md', '"." or ".."'],
    ['a backslash', 'profiles\\reviewer.md', 'backslash'],
    ['a glob', 'profiles/*.md', 'glob characters'],
    ['a profile id', 'nevo-agents:reviewer', 'profile id'],
  ])('refuses %s, saying what to fix', async (_name, profile, reason) => {
    const result = await load(profile);

    expect(result.problems).toContainEqual(
      expect.objectContaining({
        severity: 'error',
        source: 'agent-archetype/reviewer.yaml',
        location: '/profile',
        message: expect.stringContaining(reason) as unknown,
      }),
    );
    expect(result.problems.find((problem) => problem.location === '/profile')?.message).toContain(
      'from the repository root',
    );
  });
});
