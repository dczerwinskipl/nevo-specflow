import { ProjectGitCapabilities, SpecCapabilities } from '@nevo/specflow-contracts/specs';
import type { FirstStepNotStarted } from '@nevo/specflow-contracts/workflow';
import { withClosing, type ClosingHost, type SpecFlowEngine } from '@nevo/specflow-engine';

import type { RuntimeFeature } from '../runtime-feature';
import type { ProjectIdSource } from './scope';
import { defaultSpecsFeatureConfig, type SpecsFeatureConfig } from './configuration';
import { specsCreateEndpoint } from './create/endpoint';
import { registerSpecsOperationList } from './create/operation-list';
import {
  createFirstStep,
  firstStepIntentDirectory,
  type CreateFirstStep,
  type FirstStepStarter,
} from './create/first-step';
import { specsCloseEndpoint, type ReleaseWorkspace, type RunningSessions } from './close/endpoint';
import type { OpenChangeRequestOf } from './close/open-request';
import { specsBranchComparisonEndpoint } from './branch-update/comparison-endpoint';
import { specsBranchUpdateEndpoint } from './branch-update/endpoint';
import type { BranchReads, LastMergedChangesOf, MergedChangesOf } from './branch-update/reads';
import { specsOverviewEndpoint } from './overview/endpoint';
import type { SpecsOverviewRepository } from './overview/repository/read-repository';
import {
  createEngineSpecsOverviewRepository,
  type OverviewExecution,
} from './overview/repository/engine-repository';
import type { OverviewRowAttentionSources } from './overview/current/row-attention';
import { mayCloseThroughRequest } from './close/authorization';
import { createClosings, type Closings, type ReadClosings } from './closing/closings';
import { specificationClosingEndpoint } from './closing/endpoint';
import { specificationWorkspaceEndpoint } from './workspace/endpoint';
import { createEngineWorkspaceRepository } from './workspace/engine-repository';
import type {
  SpecificationWorkspaceRepository,
  WorkspaceContributions,
} from './workspace/repository';
import type { SessionCoordinator, SessionReferenceOwner, ViewableSessions } from '../sessions';
import type { RequestAuthorization } from '../auth';
import type { OperationEventsStreamOptions, OperationProgressRegistry } from '../operations';

export interface SpecsFeatureDependencies {
  readonly overviewRepository?: SpecsOverviewRepository;
  readonly engine?: SpecFlowEngine;
  /** Whether this Runtime has the project, and goes on with its closings. Absent: it does not. */
  readonly ownsProject?: () => boolean;
  /** The project's Git host for a Close through a pull request; without it such a Close is refused. */
  readonly closingHost?: () => Promise<ClosingHost>;
  readonly workspaceRepository?: SpecificationWorkspaceRepository;
  readonly contributions?: WorkspaceContributions;
  /** The workflow owner's execution facts of each listed Specification (project mode Overview). */
  readonly overviewExecution?: OverviewExecution;
  /**
   * The rest of each Overview's Requires attention, for its list row (project mode): the Sessions
   * that wait for the owner's input and the Tasks' interrupted agent attempts.
   */
  readonly overviewRowAttention?: OverviewRowAttentionSources;
  readonly sessions?: SessionReferenceOwner;
  /** The Runtime's project when there is no Engine to read it from (demo catalogue); see `specScope`. */
  readonly projectId?: ProjectIdSource;
  /** What the Runtime holds open in a checkout, released before Close may delete it (E9). */
  readonly releaseWorkspace?: ReleaseWorkspace;
  /** The Sessions whose Turn runs in a workspace now; Close refuses to remove such a checkout. */
  readonly runningSessions?: RunningSessions;
  /** The Sessions a refused Close may name to the caller. */
  readonly viewableSessions?: ViewableSessions;
  /**
   * The Session coordinator of branch update's Resolve with agent and Stop agent & abort (#264).
   * Absent (or answering `undefined`): this Runtime runs no agent Session for an update.
   */
  readonly branchUpdateSessions?: () => SessionCoordinator | undefined;
  /** The merged change requests of a Specification's branch, from its Git host (ADR 0048). */
  readonly mergedChanges?: MergedChangesOf;
  readonly lastMergedChanges?: LastMergedChangesOf;
  readonly openChangeRequest?: OpenChangeRequestOf;
  /** Explicit reads of a Specification's branch where there is no Engine (the demo). */
  readonly branchReads?: BranchReads;
  /**
   * The agent start of Create's first-step intents (agent step execution). Absent: this Runtime
   * runs no agent and a Create with `firstStep` is refused.
   */
  readonly firstStepStarter?: FirstStepStarter;
  /** Replaces the first-step intent owner (tests). */
  readonly firstStep?: CreateFirstStep;
  /** The authorization of a stored principal (the startup rerun of a Create checks it again). */
  readonly authorizePrincipal?: (principal: string) => RequestAuthorization | undefined;
  /** Generic operation progress registry; absent disables live progress. */
  readonly progress?: {
    readonly registry: OperationProgressRegistry;
    readonly stream?: OperationEventsStreamOptions;
    readonly now?: () => Date;
    readonly staleAfterMs?: number;
  };
}

const NO_CLOSINGS: ReadClosings = { closings: new Map(), closed: new Map() };

export interface CreateSpecsFeatureOptions {
  readonly config?: SpecsFeatureConfig;
  readonly dependencies?: SpecsFeatureDependencies;
}

export function createSpecsFeature(options: CreateSpecsFeatureOptions = {}): RuntimeFeature & {
  /**
   * The refused agent start of the first step the Specification's Create asked for, if any (the
   * workflow projection and the Activity history say it); undefined without an agent start.
   */
  firstStepNotStarted(
    specId: string,
    authz?: RequestAuthorization,
  ): Promise<FirstStepNotStarted | undefined>;
} {
  const engine = closingEngine(options.dependencies);
  // Demo data is available only through an explicit injected repository.
  // Production composition supplies the Engine; absent Engine is an unavailable
  // source, never a synthetic list of example specifications.
  /** Exists from the registration on: its loop runs with the server. */
  let closings: Closings | undefined;
  const repository =
    options.dependencies?.overviewRepository ??
    (options.dependencies?.engine
      ? createEngineSpecsOverviewRepository(
          options.dependencies.engine,
          options.dependencies.overviewExecution,
          async () => (closings ? closings.readIfReadable() : NO_CLOSINGS),
        )
      : undefined);
  // Same rule for the workspace identity: an injected repository (demo) wins, the Engine is the
  // production source and its absence is an unavailable source.
  const workspaceRepository =
    options.dependencies?.workspaceRepository ??
    (options.dependencies?.engine
      ? createEngineWorkspaceRepository(options.dependencies.engine)
      : undefined);
  const config = options.config ?? defaultSpecsFeatureConfig();
  const projectId: ProjectIdSource = () =>
    options.dependencies?.projectId?.() ?? options.dependencies?.engine?.context.project.projectId;
  const starter = options.dependencies?.firstStepStarter;
  const firstStep =
    options.dependencies?.firstStep ??
    (engine && starter
      ? createFirstStep({ starter, directory: () => firstStepIntentDirectory(engine) })
      : undefined);

  return {
    firstStepNotStarted: async (specId, authz) => firstStep?.notStartedOf(specId, authz),
    authorizationResources: [SpecCapabilities, ProjectGitCapabilities],
    register(app) {
      if (engine) {
        const active = createClosings({
          engine,
          ...(options.dependencies?.releaseWorkspace
            ? { releaseWorkspace: options.dependencies.releaseWorkspace }
            : {}),
          log: app.log,
        });
        closings = active;
        app.addHook('onListen', (done) => {
          if (options.dependencies?.ownsProject?.() === true) {
            active.start();
          }

          done();
        });
        app.addHook('preClose', (done) => {
          active.stop();
          done();
        });
      }

      const shown = closings ? { closings } : {};
      app.register(specsCreateEndpoint, {
        engine: options.dependencies?.engine,
        ...(firstStep ? { firstStep } : {}),
        ...(options.dependencies?.authorizePrincipal
          ? { authorizePrincipal: options.dependencies.authorizePrincipal }
          : {}),
        projectId,
        ...(options.dependencies?.progress
          ? {
              progress: options.dependencies.progress.registry,
              ...(options.dependencies.progress.stream
                ? { stream: options.dependencies.progress.stream }
                : {}),
              ...(options.dependencies.progress.now
                ? { now: options.dependencies.progress.now }
                : {}),
              ...(options.dependencies.progress.staleAfterMs !== undefined
                ? { staleAfterMs: options.dependencies.progress.staleAfterMs }
                : {}),
            }
          : {}),
      });
      if (options.dependencies?.progress) {
        registerSpecsOperationList(app, {
          engine: options.dependencies.engine,
          firstStep,
          registry: options.dependencies.progress.registry,
          ...(options.dependencies.progress.now ? { now: options.dependencies.progress.now } : {}),
          ...(options.dependencies.progress.staleAfterMs !== undefined
            ? { config: { staleAfterMs: options.dependencies.progress.staleAfterMs } }
            : {}),
        });
      }

      app.register(specsCloseEndpoint, {
        ...(engine ? { engine } : {}),
        ...(options.dependencies?.releaseWorkspace
          ? { releaseWorkspace: options.dependencies.releaseWorkspace }
          : {}),
        ...(options.dependencies?.runningSessions
          ? { runningSessions: options.dependencies.runningSessions }
          : {}),
        ...(options.dependencies?.viewableSessions
          ? { viewableSessions: options.dependencies.viewableSessions }
          : {}),
        ...(options.dependencies?.lastMergedChanges
          ? { lastMergedChanges: options.dependencies.lastMergedChanges }
          : {}),
        ...(options.dependencies?.openChangeRequest
          ? { openChangeRequest: options.dependencies.openChangeRequest }
          : {}),
        ...shown,
      });
      app.register(specificationClosingEndpoint, { ...(engine ? { engine } : {}), ...shown });
      app.register(specsBranchUpdateEndpoint, {
        engine: options.dependencies?.engine,
        projectId,
        ...(options.dependencies?.branchReads ? { reads: options.dependencies.branchReads } : {}),
        ...(options.dependencies?.mergedChanges
          ? { mergedChanges: options.dependencies.mergedChanges }
          : {}),
        ...(options.dependencies?.lastMergedChanges
          ? { lastMergedChanges: options.dependencies.lastMergedChanges }
          : {}),
        ...(options.dependencies?.branchUpdateSessions
          ? { sessions: options.dependencies.branchUpdateSessions }
          : {}),
      });
      app.register(specsBranchComparisonEndpoint, {
        engine: options.dependencies?.engine,
        projectId,
        ...(options.dependencies?.branchReads ? { reads: options.dependencies.branchReads } : {}),
        ...(options.dependencies?.mergedChanges
          ? { mergedChanges: options.dependencies.mergedChanges }
          : {}),
      });
      app.register(specsOverviewEndpoint, {
        repository,
        currentSections: config.overview.current.sections,
        projectId,
        ...(options.dependencies?.overviewRowAttention
          ? { rowAttention: options.dependencies.overviewRowAttention }
          : {}),
        ...shown,
      });
      app.register(specificationWorkspaceEndpoint, {
        repository: workspaceRepository,
        contributions: options.dependencies?.contributions,
        sessions: options.dependencies?.sessions,
        projectId,
        ...shown,
      });
    },
  };
}

/** The Engine that can close through a pull request, for the person who asked for it. */
function closingEngine({ engine, closingHost, authorizePrincipal }: SpecsFeatureDependencies = {}):
  SpecFlowEngine | undefined {
  if (!engine || !closingHost) {
    return engine;
  }

  return withClosing(engine, {
    host: closingHost,
    mayClose: (person, specId) => {
      const authz = authorizePrincipal?.(person);

      return Promise.resolve(
        authz !== undefined &&
          mayCloseThroughRequest(authz, engine.context.project.projectId, specId),
      );
    },
  });
}
