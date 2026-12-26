import { describe, expect, it } from 'vitest';

import {
  judgeAgentCliCommand,
  partitionAgentPermissionRules,
} from '../documents/agent-permission-rules';
import { AGENT_COMMANDS } from './agent-commands';
import { defaultAgentAllowlist } from './agent-permissions';

describe('defaultAgentAllowlist', () => {
  it.each(['claude', 'antigravity', 'codex'])(
    'derives a CLI rule per command of the agent command table for %s and passes its own check',
    (provider) => {
      const rules = defaultAgentAllowlist(provider);

      expect(rules.every((rule) => rule.startsWith('Bash(nevo-specflow '))).toBe(true);
      for (const path of Object.keys(AGENT_COMMANDS)) {
        expect(rules).toContain(`Bash(nevo-specflow ${path} *)`);
      }

      expect(rules.length).toBeLessThanOrEqual(64);
      expect(partitionAgentPermissionRules(rules).ignored).toEqual([]);
    },
  );

  it.each([
    [
      'nevo-specflow tasks create S export --title Export --content-file .nevo/local/scratch/t.md',
      true,
    ],
    [
      'cd /work/repo && nevo-specflow tasks propose-change S api --content-file .nevo/local/scratch/task.md --expected-revision r --reason-file .nevo/local/scratch/why.md',
      true,
    ],
    ['nevo-specflow notes resolve S n-1 --as task-created --decision d-1 --reason Done', true],
    ['nevo-specflow notes escalate S n-1 --reason Why --no-recommendation', true],
    ['nevo-specflow specs documents add S', true],
    ['nevo-specflow specs close S', false],
    ['nevo-specflow notes decide S n-1 --instruction Go', false],
    ['git commit -am Done', false],
    ['npm install left-pad', false],
    ['nevo-specflow notes resolve S n-1 && git push', false],
  ])('judges %j: approved %s', (command, approved) => {
    const { kind } = judgeAgentCliCommand(command, defaultAgentAllowlist('codex'));

    expect(kind === 'allowlisted').toBe(approved);
  });

  it('has no default for a provider without an allowlist', () => {
    expect(defaultAgentAllowlist('unknown-provider')).toEqual([]);
  });
});
