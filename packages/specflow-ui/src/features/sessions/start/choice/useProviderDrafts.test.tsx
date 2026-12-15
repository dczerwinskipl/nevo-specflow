// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { StartProvider } from '../catalogue/startCatalogue';
import { restoreAgentChoice, type AgentChoice } from './agentChoice';
import { restoreProviderDraft, type ProviderModelChoice } from './providerDraft';
import { useProviderDrafts } from './useProviderDrafts';

const provider: StartProvider = {
  id: 'a',
  title: 'A',
  icon: undefined,
  available: true,
  models: [{ id: 'first', title: 'First', efforts: ['low', 'high'], modeIds: ['ask'] }],
  modes: [{ id: 'ask', title: 'Ask', available: true }],
  defaultModeId: 'ask',
};
const initial = { providerId: 'a', modelId: 'first', effort: 'high' };

describe('form-local provider drafts', () => {
  it('remembers the displayed initial choice and each edited provider without preinitializing others', () => {
    const { result } = renderHook(() => useProviderDrafts<ProviderModelChoice>((choice) => choice));
    let selected: ProviderModelChoice = initial;
    const choose = (next: ProviderModelChoice) =>
      act(() => {
        selected = result.current.select(selected, next);
      });
    choose({ providerId: 'b', modelId: 'b-first' });
    expect(selected).toEqual({ providerId: 'b', modelId: 'b-first' });
    choose({ providerId: 'b', modelId: 'b-edited', effort: 'low' });
    choose({ providerId: 'c', modelId: 'c-first' });
    choose({ providerId: 'a', modelId: 'a-fallback' });
    expect(selected).toEqual(initial);
    choose({ providerId: 'b', modelId: 'b-fallback' });
    expect(selected).toEqual({ providerId: 'b', modelId: 'b-edited', effort: 'low' });
  });

  it('revalidates only on revisit, preserving current choices through background catalogue changes', () => {
    let served = provider;
    const { result, rerender } = renderHook(() =>
      useProviderDrafts<ProviderModelChoice>((choice) =>
        restoreProviderDraft(choice, served, undefined),
      ),
    );
    act(() => {
      result.current.select(initial, { providerId: 'b', modelId: '' });
    });
    served = { ...provider, models: [{ ...provider.models[0]!, efforts: ['low'] }] };
    rerender();
    let returned: ProviderModelChoice | undefined;
    act(() => {
      returned = result.current.select(
        { providerId: 'b', modelId: '' },
        { providerId: 'a', modelId: 'first' },
      );
    });
    expect(returned).toEqual({ ...initial, effort: undefined });
    served = { ...provider, models: [{ ...provider.models[0]!, id: 'replacement' }] };
    rerender();
    act(() => {
      returned = result.current.select(
        { providerId: 'b', modelId: '' },
        { providerId: 'a', modelId: 'replacement' },
      );
    });
    expect(returned).toEqual({ providerId: 'a', modelId: '', effort: undefined });
  });

  it('carries history through a form remount, but unrelated forms start without it', () => {
    const first = renderHook(() => useProviderDrafts<ProviderModelChoice>((choice) => choice));
    act(() => {
      first.result.current.select(initial, { providerId: 'b', modelId: '' });
    });
    const carried = first.result.current.drafts;
    first.unmount();
    const second = renderHook(() =>
      useProviderDrafts<ProviderModelChoice>((choice) => choice, carried),
    );
    let returned: ProviderModelChoice | undefined;
    act(() => {
      returned = second.result.current.select(
        { providerId: 'b', modelId: '' },
        { providerId: 'a', modelId: 'fallback' },
      );
    });
    expect(returned).toEqual(initial);
    const other = renderHook(() => useProviderDrafts<ProviderModelChoice>((choice) => choice));
    act(() => {
      returned = other.result.current.select(
        { providerId: 'b', modelId: '' },
        { providerId: 'a', modelId: 'fallback' },
      );
    });
    expect(returned?.modelId).toBe('fallback');
  });

  it('keeps choices of an unavailable provider, distinguishes no model choice, and applies New Session mode rules', () => {
    expect(
      restoreProviderDraft<ProviderModelChoice>(
        initial,
        { ...provider, available: false },
        undefined,
      ),
    ).toEqual(initial);
    expect(
      restoreProviderDraft<ProviderModelChoice>(initial, { ...provider, models: [] }, undefined),
    ).toEqual({
      providerId: 'a',
      modelId: '',
      effort: undefined,
    });
    const choice: AgentChoice = { ...initial, mode: 'withdrawn' };
    expect(restoreAgentChoice(choice, provider)).toEqual({ ...choice, mode: 'ask' });
    expect(restoreAgentChoice(choice, { ...provider, models: [] })).toEqual({
      providerId: 'a',
      modelId: '',
      effort: 'provider-default',
      mode: 'ask',
    });
  });
});
