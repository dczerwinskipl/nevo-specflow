// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCheckContinueAgain } from './useCheckContinueAgain';

describe('Check again after a refused Continue', () => {
  it('reads once for clicks before the button re-renders, then drops the answered refusal', async () => {
    let answer: () => void = () => undefined;
    const commands = {
      refresh: vi.fn(() => new Promise<void>((resolve) => (answer = resolve))),
      continueAttempt: { reset: vi.fn() },
    };
    const { result } = renderHook(() => useCheckContinueAgain(commands));

    act(() => {
      result.current.check();
      result.current.check();
    });
    expect(result.current.checking).toBe(true);
    expect(commands.refresh).toHaveBeenCalledOnce();
    await act(() => {
      answer();

      return Promise.resolve();
    });

    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(commands.continueAttempt.reset).toHaveBeenCalledOnce();
  });
});
