import {
  listClosings,
  readClosings,
  readClosingsOf,
  type ClosedSpecification,
  type PublicClosing,
  type SpecificationClosings,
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
  /** {@link readIfReadable} for one Specification, as it is now. */
  readonly readOfIfReadable: (specId: string) => Promise<SpecificationClosings | undefined>;
  readonly show: (closing: PublicClosing, authz: RequestAuthorization) => SpecificationClosing;
  /** Whether the pull requests are told to this caller, as {@link show} does. */
  readonly seesRepository: (authz: RequestAuthorization) => boolean;
}

/** By Specification. */
export interface ReadClosings {
  /** Those that are not over. */
  readonly closings: ReadonlyMap<string, PublicClosing>;
  /** The last Close through a pull request of each; it can have been opened again since. */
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
  const ifReadable = <T>(read: Promise<T>) =>
    read.catch((error: unknown) => {
      onFailure(error);

      return undefined;
    });
  /** The last one of each. */
  const bySpec = <T extends { readonly specId: string }>(all: readonly T[]) =>
    new Map(all.map((one) => [one.specId, one]));

  const sees = (authz: RequestAuthorization) =>
    seesRepository(authz, engine.context.project.projectId);

  return {
    ...loop,
    list: async () => bySpec(await listClosings(engine)),
    readIfReadable: () =>
      ifReadable(
        readClosings(engine).then(({ closings, closed }) => ({
          closings: bySpec(closings),
          closed: bySpec(closed),
        })),
      ),
    readOfIfReadable: (specId) => ifReadable(readClosingsOf(engine, specId)),
    show(closing, authz) {
      const failedAt = loop.failedAt(closing.operationId);

      return shownClosing(closing, {
        seesRepository: sees(authz),
        isInterrupted: loop.isInterrupted(closing),
        ...(failedAt !== undefined ? { failedAt } : {}),
      });
    },
    seesRepository: sees,
  };
}
