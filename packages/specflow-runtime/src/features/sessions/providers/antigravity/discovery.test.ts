import { describe, expect, it } from 'vitest';
import {
  antigravityArguments,
  antigravityMessage,
  antigravityMode,
  antigravityModels,
} from './discovery';

const selection = { providerId: 'antigravity', mode: 'workspace-write' } as const;

describe('Antigravity native selection', () => {
  it('defaults to Agent and keeps native Plan separate from read-only authority', () => {
    expect(antigravityMode(selection).nativeMode).toBe('accept-edits');
    expect(antigravityMode({ ...selection, providerModeId: 'plan' })).toMatchObject({
      nativeMode: 'plan',
      mode: 'workspace-write',
    });
    expect(() => antigravityMode({ ...selection, mode: 'read-only' })).toThrow();
    expect(() => antigravityMode({ ...selection, providerModeId: 'always-proceed' })).toThrow();
  });

  it('resumes only the exact native context and preserves separate literal arguments', () => {
    const args = antigravityArguments(
      { ...selection, modelId: 'fixture-model', effort: 'low' },
      { nativeSessionId: 'original-context', resume: true },
    );
    expect(args).not.toContain('--sandbox');
    expect(args.slice(-6)).toEqual([
      '--conversation',
      'original-context',
      '--model',
      'fixture-model',
      '--effort',
      'low',
    ]);
    expect(args).not.toContain('--continue');
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(
      antigravityArguments(selection, { nativeSessionId: 'reservation', resume: false }),
    ).not.toContain('--conversation');
    expect(() =>
      antigravityArguments(selection, { nativeSessionId: '../other', resume: true }),
    ).toThrow();
  });

  const inMode = (providerModeId: string) =>
    ({
      ...selection,
      mode: providerModeId === 'unrestricted' ? 'unrestricted' : 'workspace-write',
      providerModeId,
    }) as const;

  it.each([
    ['accept-edits', ['--mode', 'accept-edits']],
    ['unrestricted', ['--mode', 'accept-edits', '--dangerously-skip-permissions']],
    ['plan', ['--mode', 'plan']],
  ])('never expands commands in %s, in a new and in a resumed conversation', (modeId, mode) => {
    const common = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
    const launch = [...common, '--disable-slash-commands', ...mode];
    expect(antigravityArguments(inMode(modeId))).toEqual(launch);
    expect(
      antigravityArguments(inMode(modeId), { nativeSessionId: 'context', resume: true }),
    ).toEqual([...launch, '--conversation', 'context']);
  });

  it.each(['/goal do it', '/src/a.ts explain', '  \n/clear', 'first\n/plan', '@src/a.ts', '!ls'])(
    'sends %j as written, and asks for a plan only in Plan',
    (message) => {
      expect(antigravityMessage(selection, message)).toBe(message);
      expect(antigravityMessage(inMode('accept-edits'), message)).toBe(message);
      expect(antigravityMessage(inMode('unrestricted'), message)).toBe(message);
      const planned = antigravityMessage(inMode('plan'), message);
      expect(planned).toMatch(
        /^Note from SpecFlow, not from the owner: this Turn is in Plan mode\. /,
      );
      expect(planned.endsWith('\n\nThe message of this Turn:\n\n' + message)).toBe(true);
    },
  );
});

describe('Antigravity native model catalogue', () => {
  it('reads native rows without guessing per-model effort support', () => {
    expect(
      antigravityModels('Fetching models...\nfixture-one\tFixture One\nfixture-two  Fixture Two\n'),
    ).toEqual([
      { modelId: 'fixture-one', title: 'Fixture One', efforts: [] },
      { modelId: 'fixture-two', title: 'Fixture Two', efforts: [] },
    ]);
  });

  it('rejects ambiguous, duplicated and unbounded catalogues', () => {
    for (const value of [
      '',
      'diagnostic message',
      'one  Model\none  Other',
      'one  ' + 'a'.repeat(513),
    ]) {
      expect(() => antigravityModels(value)).toThrow();
    }

    expect(() => antigravityModels('a'.repeat(128 * 1024 + 1))).toThrow();
    expect(() =>
      antigravityModels(Array.from({ length: 101 }, (_, index) => `m${index}  Model`).join('\n')),
    ).toThrow();
  });
});
