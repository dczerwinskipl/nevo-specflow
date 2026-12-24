// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useSecondarySplit } from './useSecondarySplit';

const navigation = vi.hoisted(() => ({ isOpen: true }));
vi.mock('@nevo/ui', () => ({ useSecondaryNavigation: () => navigation }));

it('gives half to a surface that takes it, for the latest open that succeeded', async () => {
  const { result, rerender } = renderHook(() => useSecondarySplit());
  const open = (opening: Promise<boolean>, half: boolean) =>
    act(async () => {
      result.current.recordOpen(opening, half);
      await opening;
    });

  expect(result.current.split).toBe('primary');
  await open(Promise.resolve(true), true);
  expect(result.current.split).toBe('balanced');

  // Refused by a leave guard: what is shown stays, and so does its width.
  await open(Promise.resolve(false), false);
  expect(result.current.split).toBe('balanced');

  // An earlier open that settles after the latest one decides nothing.
  let settle!: (opened: boolean) => void;
  const late = new Promise<boolean>((resolve) => (settle = resolve));
  act(() => result.current.recordOpen(late, true));
  await open(Promise.resolve(true), false);
  await act(async () => {
    settle(true);
    await late;
  });
  expect(result.current.split).toBe('primary');

  await open(Promise.resolve(true), true);
  navigation.isOpen = false;
  rerender();
  expect(result.current.split).toBe('primary');
});
