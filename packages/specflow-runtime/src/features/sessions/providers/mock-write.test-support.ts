import { randomUUID } from 'node:crypto';
import type { DriverFact } from '../persistence/protocol';
import type { EmitFact, Invocation, SessionDriver } from './driver';
import { createMockDriver } from './mock';
import type { NativeProcessIdentity } from './process';

/**
 * A process of the other platform: this host can prove neither that it runs nor that it stopped, so
 * a Turn that lost it keeps its unknown outcome.
 */
export const undecidableProcess = (): NativeProcessIdentity =>
  process.platform === 'win32'
    ? { platform: 'posix', groupId: 4242 }
    : {
        platform: 'windows',
        pid: 4242,
        createdAt: '1',
        job: 'Local\\NevoSession-' + randomUUID(),
      };

/**
 * A minimal writable test driver (the mock driver is read-only): each Turn records a fake process
 * identity, crosses the dispatch barrier, correlates its native context, runs `turn` (what the
 * "agent" does; it sees the Turn's cancellation as `signal`) and completes, with positive native-stop
 * evidence. A `turn` that throws leaves the
 * Turn's outcome unverified, as a lost provider does; the Runtime then settles it at once where it
 * can prove that `process` stopped. Shared by the Runtime tests of agent Turns.
 */
export function createWritableTestDriver(
  turn: (invocation: Invocation, emit: EmitFact, signal: AbortSignal) => Promise<void>,
  options: {
    providerId?: string;
    process?: NativeProcessIdentity;
    /** How the provider says a Turn ended (completed by default). */
    result?: Extract<DriverFact, { kind: 'outcome' }>;
  } = {},
): SessionDriver {
  const providerId = options.providerId ?? 'controlled';
  const mock = createMockDriver();

  return {
    ...mock,
    supportsManagedWrites: true,
    supportsSessionWorkspaces: true,
    describe: () => ({
      ...mock.describe(),
      providerId,
      modes: ['read-only', 'workspace-write'],
    }),
    validate: () => undefined,
    contextScope: () => 'account',
    start(invocation, emit, signal) {
      const result = options.result ?? { kind: 'outcome' as const, outcome: 'completed' as const };
      const done = (async () => {
        await invocation.recordProcess?.(options.process ?? { platform: 'posix', groupId: 4242 });
        await invocation.beforeDispatch?.();
        if (invocation.providerContext) {
          await emit({
            kind: 'correlation',
            providerSessionId: invocation.providerContext.nativeSessionId,
          });
        }

        await turn(invocation, emit, signal);
        await emit(result);
      })();

      return {
        done,
        settlement: done.then(() => ({
          process: 'stopped' as const,
          source: 'native-result' as const,
          result,
        })),
        respond: () => Promise.resolve({ deliveredKeys: [] }),
      };
    },
  };
}
