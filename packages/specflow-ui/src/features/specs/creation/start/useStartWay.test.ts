// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { startWayKey, useStartWay } from './useStartWay';

beforeEach(() => localStorage.clear());

const opened = (initial?: 'manual' | 'agent') => renderHook(() => useStartWay(initial)).result;

describe('the way to start of a Create form', () => {
  it('is Manually until one is chosen, then the last one chosen', () => {
    const first = opened();
    expect(first.current.way).toBe('manual');
    act(() => first.current.choose('agent'));
    expect(first.current.way).toBe('agent');
    expect(opened().current.way).toBe('agent');
  });

  it('keeps the remembered way when only this form changes', () => {
    const earlier = opened();
    act(() => earlier.current.choose('agent'));
    const form = opened();
    act(() => form.current.setWay('manual'));
    expect(form.current.way).toBe('manual');
    expect(opened().current.way).toBe('agent');
  });

  it('opens a restored draft in its own way', () => {
    const earlier = opened();
    act(() => earlier.current.choose('agent'));
    expect(opened('manual').current.way).toBe('manual');
  });

  it('reads an unknown stored value as Manually', () => {
    localStorage.setItem(startWayKey, JSON.stringify('from-an-idea'));
    expect(opened().current.way).toBe('manual');
  });
});
