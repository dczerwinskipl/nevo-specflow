import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import type { SpecFlowEngine } from '../application';
import { mapBounded, READ_GIT_CONCURRENCY } from '../concurrency';
import type { WorkspaceRegistry } from '../project/workspace/registry/types';
import { readProjectGitPolicy } from '../version-control/worktrees/config';
import type { GitWorktreePolicy } from '../version-control/worktrees/policy';
import {
  discoverSpecifications,
  resolveSpecification,
  type DiscoveredSpecification,
  type ListedSpecification,
} from './discovery';
import { runReadRequest } from '../project/request-verification-memo';
import { readBoundedBytes, readManifestTextBounded } from './bounded-read';
import { readCommittedSpecification, type CommittedSpecification } from './committed-specification';
import { integrationBranchOf, type IntegrationBranch } from './integration-branch';
import { OVERVIEW_DOCUMENT_ID } from './documents';
import { parseSpecificationManifestText, SpecificationError } from './model';

type AvailableSpec = Extract<DiscoveredSpecification, { readonly status: 'available' }>;

export type CanonicalSpecSource =
  | (Exclude<ListedSpecification, { readonly status: 'available' }> & {
      /** What Git still knows of it, when the caller asked (`committed`); absent with Git off. */
      readonly committed?: CommittedSpecification;
    })
  | (AvailableSpec & {
      readonly sourceUpdatedAt: string;
      readonly sourceRevision: string;
      /**
       * The first bytes of the registered overview, decoded as text, when the caller asked for them
       * (`overviewPrefixBytes`). Absent when not requested, not registered, missing or unreadable:
       * an overview problem never fails the manifest read.
       */
      readonly overviewPrefix?: string;
      /** The Git checkout the Specification is in, when the caller asked (`checkout`); absent with Git off. */
      readonly checkout?: CanonicalSpecCheckout;
    });

/**
 * The Git checkout a Specification is registered in, as the registry and the Git policy describe it:
 * facts of its registration and configuration (what Create made, what is configured), never the
 * checkout's current Git state. Its current branch, HEAD and working tree are read with Git by the
 * reads that need them.
 */
export interface CanonicalSpecCheckout {
  /** `primary`: the Project Home checkout (the main folder); `linked`: a registered worktree. */
  readonly kind: 'primary' | 'linked';
  /**
   * The branch Create made for this linked checkout; it may be on another branch or detached now.
   * Absent on the primary checkout and on workspaces created before it was recorded.
   */
  readonly createdBranch?: string;
  /** The integration branch it is configured with (`integrationBranchOf`); absent when none is. */
  readonly integrationBranch?: IntegrationBranch;
}

/** Bounded extras read within the same canonical read (no second registry resolve). */
export interface CanonicalSpecSourceReadOptions {
  /** Read at most this many bytes of each included Specification's overview, never the whole file. */
  readonly overviewPrefixBytes?: number;
  /**
   * Describe each included Specification's checkout (`CanonicalSpecCheckout`) from the registry this
   * read already verified and the Git policy (configuration files; no Git process). Absent while Git
   * is off. While the policy cannot be read it is what the registry says, without an integration
   * branch: the reads that need Git are then still asked, and refuse with the policy's error.
   */
  readonly checkout?: boolean;
  /**
   * Name each Specification that cannot be read from its checkout by its last commit, with Git. Every
   * other one is read without a Git process.
   */
  readonly committed?: boolean;
}

export type CanonicalDocumentRead =
  | {
      readonly status: 'available';
      readonly relativePath: string;
      readonly content: string;
      readonly sourceRevision: string;
    }
  | { readonly status: 'workspace_unavailable'; readonly reason: string }
  | { readonly status: 'manifest_missing' }
  | { readonly status: 'document_missing' };

/**
 * Engine owns canonical bytes, provenance and validation; Runtime owns projections.
 * A scoped read skips excluded linked bindings, but still validates all primary
 * manifests because unbound primary identities cannot be enumerated without them.
 */
export function readCanonicalSpecSources(
  engine: SpecFlowEngine,
  isIncluded?: (specId: string) => boolean,
  options?: CanonicalSpecSourceReadOptions,
): Promise<readonly CanonicalSpecSource[]> {
  // Read-only: verify each workspace once for this request.
  return runReadRequest(() => readSourcesInRequest(engine, isIncluded, options));
}

async function readSourcesInRequest(
  engine: SpecFlowEngine,
  isIncluded?: (specId: string) => boolean,
  options?: CanonicalSpecSourceReadOptions,
): Promise<readonly CanonicalSpecSource[]> {
  // Discovery validates a registry snapshot, but files are opened afterwards.
  // Detect a new binding/registration published during that second stage.
  const registry = await engine.readRegistry();
  const [discovered, policy] = await Promise.all([
    discoverSpecifications(engine, isIncluded),
    options?.checkout || options?.committed ? readGitPolicyForCheckout(engine) : undefined,
  ]);
  const sources = await mapBounded(
    discovered,
    READ_GIT_CONCURRENCY,
    async (item): Promise<CanonicalSpecSource> => {
      if (item.status !== 'available') {
        return options?.committed && policy?.enabled !== false
          ? {
              ...item,
              committed: await readCommittedSpecification(
                engine.context,
                registry.workspaces.find(({ workspaceId }) => workspaceId === item.workspaceId),
                item.specId,
              ),
            }
          : item;
      }

      const source = await readPhysicalDocument(item, 'manifest');
      if (!source) {
        throw new SpecificationError(
          'SPEC_SOURCE_INVALID',
          'Canonical manifest disappeared during read.',
        );
      }

      let latest;
      try {
        latest = parseSpecificationManifestText(
          source.content,
          item.specification.slug,
          item.specification.location,
        );
      } catch {
        throw new SpecificationError(
          'SPEC_SOURCE_INVALID',
          'Canonical manifest changed or became invalid during read.',
        );
      }

      if (latest.specId !== item.specId) {
        throw new SpecificationError(
          'SPEC_SOURCE_INVALID',
          'Canonical manifest identity changed during read.',
        );
      }

      const overviewPrefix =
        options?.overviewPrefixBytes !== undefined &&
        latest.documents.some((document) => document.id === OVERVIEW_DOCUMENT_ID)
          ? await readOverviewPrefix(item, options.overviewPrefixBytes)
          : undefined;

      const checkout =
        options?.checkout && policy?.enabled !== false
          ? checkoutOf(registry, item.workspaceId, policy)
          : undefined;

      return {
        ...item,
        specification: {
          ...latest,
          relativeManifestPath: item.specification.relativeManifestPath,
          relativeOverviewPath: item.specification.relativeOverviewPath,
        },
        sourceUpdatedAt: source.updatedAt,
        sourceRevision: source.revision,
        ...(overviewPrefix !== undefined ? { overviewPrefix } : {}),
        ...(checkout ? { checkout } : {}),
      };
    },
  );
  // The checkouts were described from this registry: it is still the current one.
  await assertRegistryRevision(engine, registry.revision);

  return sources;
}

/**
 * The Git policy, or `undefined` when it cannot be read (invalid, missing or unparsable
 * configuration): the checkout is advisory, so the read goes on, as `advisoryPolicyReason` does. The
 * reads that need Git refuse with the policy's own error.
 */
async function readGitPolicyForCheckout(
  engine: SpecFlowEngine,
): Promise<GitWorktreePolicy | undefined> {
  try {
    return (await readProjectGitPolicy(engine.context)).policy;
  } catch {
    return undefined;
  }
}

function checkoutOf(
  registry: WorkspaceRegistry,
  workspaceId: string,
  policy: GitWorktreePolicy | undefined,
): CanonicalSpecCheckout {
  const workspace = registry.workspaces.find((item) => item.workspaceId === workspaceId);
  if (!workspace) {
    // Discovery found the Specification in this workspace: the registry changed meanwhile.
    throw new SpecificationError(
      'SPEC_CONFLICT',
      'Canonical Specification binding changed during read. Re-read the source.',
    );
  }

  const integrationBranch = policy && integrationBranchOf(workspace, policy);

  return {
    kind: workspace.kind,
    ...(workspace.kind === 'linked' && workspace.branch !== undefined
      ? { createdBranch: workspace.branch }
      : {}),
    ...(integrationBranch ? { integrationBranch } : {}),
  };
}

/** Authorized callers select specId; filesystem paths never cross into Runtime. */
export function readCanonicalSpecDocument(
  engine: SpecFlowEngine,
  specId: string,
  kind: 'manifest' | 'overview',
): Promise<CanonicalDocumentRead> {
  return runReadRequest(() => readDocumentInRequest(engine, specId, kind));
}

async function readDocumentInRequest(
  engine: SpecFlowEngine,
  specId: string,
  kind: 'manifest' | 'overview',
): Promise<CanonicalDocumentRead> {
  // TypeScript callers are constrained, but a transport or JS caller may not be.
  // Never interpret an unrecognized document selector as 'overview'.
  if (kind !== 'manifest' && kind !== 'overview') {
    throw new SpecificationError('SPEC_VALIDATION_ERROR', 'Invalid canonical document kind.');
  }

  const revision = (await engine.readRegistry()).revision;
  const found = await resolveSpecification(engine, specId);
  let result: CanonicalDocumentRead;
  if (found.status === 'workspace_unavailable') {
    result = { status: 'workspace_unavailable', reason: found.reason };
  } else if (found.status === 'manifest_missing') {
    result = { status: 'manifest_missing' };
  } else {
    const source = await readPhysicalDocument(found, kind);
    if (!source) {
      result =
        kind === 'manifest' ? { status: 'manifest_missing' } : { status: 'document_missing' };
    } else {
      if (kind === 'manifest') {
        let current;
        try {
          current = parseSpecificationManifestText(
            source.content,
            found.specification.slug,
            found.specification.location,
          );
        } catch {
          throw new SpecificationError(
            'SPEC_SOURCE_INVALID',
            'Canonical manifest became invalid during document read.',
          );
        }

        if (current.specId !== specId) {
          throw new SpecificationError(
            'SPEC_SOURCE_INVALID',
            'Canonical manifest identity changed during document read.',
          );
        }
      }

      result = {
        status: 'available',
        relativePath: source.relativePath,
        content: source.content,
        sourceRevision: source.revision,
      };
    }
  }

  await assertRegistryRevision(engine, revision);

  return result;
}

async function assertRegistryRevision(engine: SpecFlowEngine, revision: number): Promise<void> {
  if ((await engine.readRegistry()).revision !== revision) {
    throw new SpecificationError(
      'SPEC_CONFLICT',
      'Canonical Specification binding changed during read. Re-read the source.',
    );
  }
}

interface PhysicalSource {
  readonly relativePath: string;
  readonly content: string;
  readonly updatedAt: string;
  readonly revision: string;
}

async function readPhysicalDocument(
  found: AvailableSpec,
  kind: 'manifest' | 'overview',
): Promise<PhysicalSource | undefined> {
  const relativePath =
    kind === 'manifest'
      ? found.specification.relativeManifestPath
      : found.specification.relativeOverviewPath;
  const path = join(found.workspaceRoot, relativePath);
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || (await realpath(path)) !== path) {
      throw new SpecificationError('SPEC_SOURCE_INVALID', 'Canonical document is redirected.');
    }

    // Metadata and bytes must come from the same opened file, not two paths
    // that could refer to different files during a concurrent atomic replace.
    const handle = await open(path, 'r');
    try {
      const openedStat = await handle.stat();
      if (!openedStat.isFile()) {
        throw new SpecificationError('SPEC_SOURCE_INVALID', 'Canonical document is not a file.');
      }

      const content =
        kind === 'manifest' ? await readManifestTextBounded(handle) : await handle.readFile('utf8');

      return {
        relativePath,
        content,
        updatedAt: openedStat.mtime.toISOString(),
        revision: createHash('sha256').update(content, 'utf8').digest('hex'),
      };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    if (error instanceof SpecificationError) {
      throw error;
    }

    throw new SpecificationError(
      'SPEC_SOURCE_INVALID',
      'Canonical document source is unavailable.',
    );
  }
}

/**
 * The first `limit` bytes of the overview, with the same redirect checks as a canonical document
 * read. Any failure (missing, redirected, unreadable) is `undefined`: the prefix is optional data.
 * A multi-byte character cut by the bound is dropped rather than decoded as a replacement character.
 */
function readOverviewPrefix(found: AvailableSpec, limit: number): Promise<string | undefined> {
  return readTextPrefix(join(found.workspaceRoot, found.specification.relativeOverviewPath), limit);
}

/** The first `limit` bytes of the regular, non-redirected file at `path` as text (module-internal). */
export async function readTextPrefix(path: string, limit: number): Promise<string | undefined> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || (await realpath(path)) !== path) {
      return undefined;
    }

    const handle = await open(path, 'r');
    try {
      if (!(await handle.stat()).isFile()) {
        return undefined;
      }

      const bytes = (await readBoundedBytes(handle, limit)).subarray(0, limit);

      // `stream: true` holds back an incomplete trailing sequence instead of emitting U+FFFD.
      return new TextDecoder('utf-8').decode(bytes, { stream: true });
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
