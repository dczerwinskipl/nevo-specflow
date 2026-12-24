import { describe, expect, it } from 'vitest';
import { roleChoice, roleProvider } from './providerDraft';

const provider = {
  providerId: 'claude',
  models: [
    { modelId: 'default', title: 'Default', efforts: ['low'], resolvedModelId: 'claude-opus-5-5' },
    {
      modelId: 'opus',
      title: 'Opus',
      efforts: ['low', 'high'],
      resolvedModelId: 'claude-opus-5-5',
    },
  ],
};
const chosen = (model?: string, effort?: string) => {
  const { providerId: _providerId, ...rest } = roleChoice(provider, [
    { provider: 'codex', model: 'other', effort: 'max' },
    { provider: 'claude', ...(model ? { model } : {}), ...(effort ? { effort } : {}) },
  ]);

  return rest;
};

describe('roleProvider', () => {
  const startable = [{ id: 'antigravity' }, { id: 'claude' }, { id: 'codex' }];

  it('takes the first the role prefers that can start, whatever the order of the catalogue', () => {
    const role = [{ provider: 'gone' }, { provider: 'codex' }, { provider: 'claude' }];

    expect(roleProvider(startable, role)?.id).toBe('codex');
  });

  it('takes another one that can start only when none the role names can', () => {
    expect(roleProvider(startable, [{ provider: 'gone' }])?.id).toBe('antigravity');
    expect(roleProvider(startable, undefined)?.id).toBe('antigravity');
    expect(roleProvider([], [{ provider: 'codex' }])).toBeUndefined();
  });
});

describe('roleChoice', () => {
  it('takes the model and the effort the role names for the provider', () => {
    expect(chosen('opus', 'high')).toEqual({ modelId: 'opus', effort: 'high' });
    // Named by the version an alias runs now, never the one the provider may change.
    expect(chosen('claude-opus-5-5', 'high')).toEqual({ modelId: 'opus', effort: 'high' });
  });

  it('takes the effort for the first model when the role names no model', () => {
    expect(chosen(undefined, 'low')).toEqual({ modelId: 'default', effort: 'low' });
    expect(chosen(undefined, 'high')).toEqual({ modelId: 'default' });
  });

  it('names no effort of the role for a model it did not mean', () => {
    expect(chosen('gone', 'low')).toEqual({ modelId: 'default' });
    expect(roleChoice(provider, [])).toEqual({ providerId: 'claude', modelId: 'default' });
    expect(roleChoice({ providerId: 'claude', models: [] }, undefined)).toEqual({
      providerId: 'claude',
      modelId: '',
    });
  });
});
