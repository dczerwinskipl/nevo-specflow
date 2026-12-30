import { listClosings, type PublicClosing, type SpecFlowEngine } from '@nevo/specflow-engine';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { FastifyBaseLogger } from 'fastify';

import type { RequestAuthorization } from '../../auth';
import type { ReleaseWorkspace } from '../close/release-workspace';
import { lookAtClosing } from './look';
import { createClosingLoop, type ClosingLoop } from './loop';
import { seesRepository, shownClosing } from './shown';

/** The closings of the project that go through a pull request, for the routes that start or show them. */
export interface Closings extends Pick<ClosingLoop, 'alone' | 'notice' | 'lookAfterCancel'> {
  /**
   * Those that are not over, by Specification. The CLI can have started one, so a read is also how
   * the loop learns of it.
   */
  readonly list: () => Promise<ReadonlyMap<string, PublicClosing>>;
  /** {@link list} for a view that has more to show: when they cannot be read, it shows none. */
  readonly listOrNone: () => Promise<ReadonlyMap<string, PublicClosing>>;
  readonly show: (closing: PublicClosing, authz: RequestAuthorization) => SpecificationClosing;
}

/** A closing as one caller may see it. */
export type ShowClosing = (closing: PublicClosing) => SpecificationClosing;

export interface ClosingsOptions {
  readonly engine: SpecFlowEngine;
  readonly releaseWorkspace?: ReleaseWorkspace;
  readonly log: FastifyBaseLogger;
}

/** `start` lets the {@link createClosingLoop loop} go on with them, in the Runtime that has the project. */
export function createClosings({
  engine,
  releaseWorkspace,
  log,
}: ClosingsOptions): Closings & Pick<ClosingLoop, 'start' | 'stop'> {
  const closings = () => listClosings(engine);
  const onFailure = (error: unknown, operationId?: string) =>
    log.warn(
      { err: error, ...(operationId !== undefined ? { operationId } : {}) },
      operationId === undefined
        ? 'The closings through a pull request could not be read'
        : 'A closing through a pull request could not go on',
    );
  const loop = createClosingLoop({
    closings,
    look: (operationId, mayRemove) =>
      lookAtClosing(
        { engine, ...(releaseWorkspace ? { releaseWorkspace } : {}) },
        operationId,
        mayRemove,
      ),
    onFailure,
  });
  const list = async () => {
    const found = await closings();
    loop.notice(found);

    return new Map(found.map((closing) => [closing.specId, closing]));
  };

  return {
    ...loop,
    list,
    listOrNone: () =>
      list().catch((error: unknown) => {
        onFailure(error);

        return new Map<string, PublicClosing>();
      }),
    show(closing, authz) {
      const failedAt = loop.failedAt(closing.operationId);

      return shownClosing(closing, {
        seesRepository: seesRepository(authz, engine.context.project.projectId),
        ...(failedAt !== undefined ? { failedAt } : {}),
      });
    },
  };
}
