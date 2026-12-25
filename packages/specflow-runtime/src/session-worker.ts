import { isMainThread, workerData } from 'node:worker_threads';

const kind = isMainThread ? undefined : (workerData as { kind?: string } | undefined)?.kind;
if (kind === 'session-store' || kind === 'session-store-probe') {
  // Only tests start the raw source; their setup bundles this module as installed builds do
  // (`test/support/session-worker-bundle.ts`), because raw modules must not be loaded in a Worker.
  const testBundle = import.meta.url.endsWith('.ts')
    ? process.env.NEVO_TEST_SESSION_WORKER
    : undefined;
  if (testBundle) {
    await import(testBundle);
  } else {
    await (kind === 'session-store'
      ? import('./features/sessions/persistence/worker')
      : import('./features/sessions/persistence/owner-probe'));
  }
}

export {};
