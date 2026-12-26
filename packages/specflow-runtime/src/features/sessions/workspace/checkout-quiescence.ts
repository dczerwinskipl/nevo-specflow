import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import {
  readRegistrySnapshot,
  type CheckoutQuiescence,
  type CheckoutQuiescenceVerdict,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { SessionsRuntime } from '../feature';
import type {
  SessionStoreOwnerProbe,
  SessionStoreOwnerProbeRequest,
} from '../persistence/owner-probe';

/** The Project's Session store directory (`<Project Home state>/sessions`). */
export function projectSessionStoreDirectory(engine: SpecFlowEngine): string {
  return join(engine.context.project.stateRoot, 'sessions');
}

/** The store's owner record as a non-owner sees it; `absent` when no store was ever created. */
export type SessionStoreOwnership = SessionStoreOwnerProbe | { readonly kind: 'absent' };

/** Reads the owner record in a short-lived Worker (synchronous SQLite stays off this thread). */
export async function inspectSessionStoreOwnership(
  directory: string,
  checkoutRoot: string,
): Promise<SessionStoreOwnership> {
  try {
    await lstat(join(directory, 'sessions.sqlite'));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { kind: 'absent' }
      : { kind: 'unknown', reason: 'the Session store cannot be inspected' };
  }

  const source = import.meta.url.endsWith('.ts')
    ? new URL('../../../session-worker.ts', import.meta.url)
    : new URL('./session-worker.js', import.meta.url);
  const request: SessionStoreOwnerProbeRequest = {
    kind: 'session-store-probe',
    directory,
    checkoutRoot,
  };

  return new Promise((resolve) => {
    const unknown: SessionStoreOwnership = {
      kind: 'unknown',
      reason: 'the Session store owner could not be read',
    };
    let settled = false;
    const settle = (result: SessionStoreOwnership) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    const worker = new Worker(source, {
      execArgv: process.execArgv.filter((value) => !value.startsWith('--input-type')),
      workerData: request,
    });
    worker.once('message', (result: SessionStoreOwnerProbe) => settle(result));
    worker.once('error', () => settle(unknown));
    worker.once('exit', () => settle(unknown));
  });
}

/**
 * The answer of a process that does not own the Session store (the CLI, or a Runtime without
 * managed Sessions): agent Sessions run only in the Runtime that owns it, so no Turn can run while
 * no Runtime owns it, except a dead owner's provider whose Turn in the checkout never settled.
 */
export function quiescenceFromOwnership(
  ownership: SessionStoreOwnership,
): CheckoutQuiescenceVerdict {
  switch (ownership.kind) {
    case 'absent':
      return { quiet: true };
    case 'live':
      return {
        quiet: false,
        sessionIds: [],
        message:
          'SpecFlow is running (process ' +
          ownership.pid +
          '), so an agent may work in the worktree. Close it from the SpecFlow UI, or stop SpecFlow first.',
      };
    case 'stopped':
      return ownership.unsettledSessionIds.length === 0
        ? { quiet: true }
        : {
            quiet: false,
            sessionIds: ownership.unsettledSessionIds,
            message:
              'An agent may still run in the worktree from before SpecFlow stopped. Start SpecFlow and close from its UI.',
          };
    case 'unknown':
      return {
        quiet: false,
        sessionIds: [],
        message:
          'SpecFlow cannot tell whether an agent works in the worktree (' +
          ownership.reason +
          '). Close it from the SpecFlow UI, or stop SpecFlow first.',
      };
  }
}

/** Checkout quiescence of a process that does not own the Project's Session store (the CLI). */
export function sessionStoreCheckoutQuiescence(engine: SpecFlowEngine): CheckoutQuiescence {
  // Read at the question, not at composition: composing a Runtime reads no Project state.
  return async (checkout) =>
    quiescenceFromOwnership(
      await inspectSessionStoreOwnership(projectSessionStoreDirectory(engine), checkout.root),
    );
}

/** The Turns of this Runtime that run in a checkout now (its in-process workspace occupancy). */
type InProcessTurns = (workspaceId: string) => readonly string[];

/**
 * The Sessions that may have an agent in a checkout, as the Runtime that owns the Session store
 * sees them: its running Turns, and every native Turn there the store holds unsettled (a Turn an
 * earlier run left `unknown` is in no occupancy, yet its provider may outlive that run on POSIX).
 */
async function ownedCheckoutSessions(
  coordinator: NonNullable<SessionsRuntime['coordinator']>,
  runningSessions: InProcessTurns,
  checkout: { readonly workspaceId: string; readonly root: string },
): Promise<readonly string[]> {
  const unsettled = await coordinator.unsettledTurnsIn(checkout.root);

  return [...new Set([...runningSessions(checkout.workspaceId), ...unsettled])];
}

/**
 * The Sessions that may have an agent in a registered workspace's checkout, for the Close preview
 * and dialog: {@link ownedCheckoutSessions} while this Runtime owns the Session store, else its
 * in-process Turns (none).
 */
export function checkoutSessions(options: {
  readonly engine: SpecFlowEngine;
  readonly sessions: SessionsRuntime;
  readonly runningSessions: InProcessTurns;
}): (workspaceId: string) => Promise<readonly string[]> {
  return async (workspaceId) => {
    const coordinator = options.sessions.coordinator;
    if (!coordinator) {
      return options.runningSessions(workspaceId);
    }

    const registry = await readRegistrySnapshot(options.engine);
    const root = registry.workspaces.find((item) => item.workspaceId === workspaceId)?.root;

    return root === undefined
      ? options.runningSessions(workspaceId)
      : ownedCheckoutSessions(coordinator, options.runningSessions, { workspaceId, root });
  };
}

/**
 * Checkout quiescence of the Runtime: while it owns the Session store (managed Sessions run), its
 * own Turns and the store's unsettled Turns in the checkout decide; otherwise it is a non-owner like
 * the CLI.
 */
export function runtimeCheckoutQuiescence(options: {
  readonly engine: SpecFlowEngine;
  readonly sessions: SessionsRuntime;
  readonly runningSessions: InProcessTurns;
}): CheckoutQuiescence {
  const outsideOwner = sessionStoreCheckoutQuiescence(options.engine);

  return async (checkout) => {
    const coordinator = options.sessions.coordinator;
    if (!coordinator) {
      return outsideOwner(checkout);
    }

    const sessionIds = await ownedCheckoutSessions(coordinator, options.runningSessions, checkout);

    return sessionIds.length === 0
      ? { quiet: true }
      : {
          quiet: false,
          sessionIds,
          message: 'An agent is still working.',
        };
  };
}
