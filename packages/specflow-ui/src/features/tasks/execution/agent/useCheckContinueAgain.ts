import { useCallback, useRef, useState } from 'react';
import { checkContinueAgain } from './agentAttempt';

/**
 * Check again after a refused Continue, once at a time: `checking` while the subject is read again
 * (the button shows it and takes no second click), then the answered refusal is dropped.
 */
export function useCheckContinueAgain(commands: Parameters<typeof checkContinueAgain>[0]) {
  const [checking, setChecking] = useState(false);
  const running = useRef(false);
  const check = useCallback(() => {
    if (running.current) {
      return;
    }

    running.current = true;
    setChecking(true);
    void checkContinueAgain(commands)
      .catch(() => undefined)
      .finally(() => {
        running.current = false;
        setChecking(false);
      });
  }, [commands]);

  return { checking, check };
}
