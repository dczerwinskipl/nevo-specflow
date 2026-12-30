import {
  listClosings,
  readClosings,
  type ClosedSpecification,
  type PublicClosing,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { FastifyBaseLogger } from 'fastify';

import type { RequestAuthorization } from '../../auth';
import type { ReleaseWorkspace } from '../close/release-workspace';
import { lookAtClosing } from './look';
import { createClosingLoop, type ClosingLoop } from './loop';
import { seesRepository, shownClosing } from './shown';

/** The closings of the project that go through a pull request, for the routes that start or show them. */
export interface Closings extends Pick<ClosingLoop, 'alone' | 'lookAfterCancel'> {
  /** Those that are not over, by Specification. */
  readonly list: () => Promise<ReadonlyMap<string, PublicClosing>>;
  /** For a view that has more to show; `undefined`: they cannot be read. */
  readonly readIfReadable: () => Promise<ReadClosings | undefined>;
  readonly show: (closing: PublicClosing, authz: RequestAuthorization) => SpecificationClosing;
}

/** By Specification. */
export interface ReadClosings {
  /** Those that are not over. */
  readonly closings: ReadonlyMap<string, PublicClosing>;
  /** The Specifications that were closed through a pull request. */
  readonly closed: ReadonlyMap<string, ClosedSpecification>;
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
  const onFailure = (error: unknown, operationId?: string) =>
    log.warn(
      { err: error, ...(operationId !== undefined ? { operationId } : {}) },
      operationId === undefined
        ? 'The closings through a pull request could not be read'
        : 'A closing through a pull request could not go on',
    );
  const loop = createClosingLoop({
    closings: () => listClosings(engine),
    look: (operationId, mayRemove) =>
      lookAtClosing(
        { engine, ...(releaseWorkspace ? { releaseWorkspace } : {}) },
        operationId,
        mayRemove,
      ),
    onFailure,
  });
  const bySpec = <T extends { readonly specId: string }>(all: readonly T[]) =>
    new Map(all.map((one) => [one.specId, one]));

  return {
    ...loop,
    list: async () => bySpec(await listClosings(engine)),
    async readIfReadable() {
      try {
        const { closings, closed } = await readClosings(engine);

        return { closings: bySpec(closings), closed: bySpec(closed) };
      } catch (error) {
        onFailure(error);

        return undefined;
      }
    },
    show(closing, authz) {
      const failedAt = loop.failedAt(closing.operationId);

      return shownClosing(closing, {
        seesRepository: seesRepository(authz, engine.context.project.projectId),
        ...(failedAt !== undefined ? { failedAt } : {}),
      });
    },
  };
}
