import { createHoldTimer } from '../hold-timer';

/**
 * Runs again the attempt commits that an unfinished Git operation makes wait (ADR 0047): Git announces
 * no end of an operation. `run` calls `wait` again while the commit still waits; the timer runs only
 * while one does.
 */
export function createWaitingCommits(run: (attemptId: string) => Promise<unknown>) {
  const timer = createHoldTimer((attemptId) => void run(attemptId).catch(() => wait(attemptId)));
  const wait = (attemptId: string): void => timer.hold(attemptId, true);

  return { wait, stop: () => timer.stop() };
}
