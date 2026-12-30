import { isExecutorIdentity } from '../../project/process/executor-identity';
import { exactKeys, isCount, isIsoInstant, isRecord } from '../durable/guards';
import { OPERATION_ID_PATTERN } from '../durable/journal-store';
import { isObjectId } from './git';
import {
  BRANCH_UPDATE_ABORTED_OUTCOMES,
  BRANCH_UPDATE_COMPLETED_OUTCOMES,
  BRANCH_UPDATE_JOURNAL_MAX_BYTES,
  BRANCH_UPDATE_JOURNAL_VERSION,
  BRANCH_UPDATE_MAX_CONFLICTS,
  BRANCH_UPDATE_MAX_INCLUDED,
  BRANCH_UPDATE_MAX_MERGED,
  BRANCH_UPDATE_MAX_RESOLVER_AGENTS,
  BRANCH_UPDATE_MAX_RESOLVERS,
  BRANCH_UPDATE_PAYLOAD_MAX_BYTES,
  branchUpdateError,
  isBranchUpdateStage,
  type BranchUpdateJournal,
} from './model';

/** What a journal is validated against: only the project it must belong to. */
export interface BranchUpdateJournalContext {
  readonly project: { readonly projectId: string };
}

const SHA256 = /^[0-9a-f]{64}$/u;
const KEBAB_CASE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/u;
const SPEC_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/u;

export function invalidBranchUpdateJournal(): Error {
  return branchUpdateError('BRANCH_UPDATE_JOURNAL_CORRUPT', 'A branch update journal is corrupt.');
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;
const isReason = (value: unknown): boolean =>
  typeof value === 'string' && value.length <= 64 && KEBAB_CASE.test(value);

function isEvidence(value: unknown, max: number): boolean {
  return (
    isRecord(value) &&
    exactKeys(value, ['sha256', 'bytes', 'count']) &&
    typeof value.sha256 === 'string' &&
    SHA256.test(value.sha256) &&
    isCount(value.bytes, BRANCH_UPDATE_PAYLOAD_MAX_BYTES) &&
    isCount(value.count, max)
  );
}

function isPlan(value: unknown): boolean {
  if (
    !isRecord(value) ||
    !exactKeys(
      value,
      [
        'specId',
        'occupants',
        'workspaceId',
        'root',
        'instanceId',
        'primary',
        'branch',
        'head',
        'integration',
        'base',
        'bridge',
        'merged',
        'mergeCommit',
        'configRevision',
        'registryRevision',
        'reviewKey',
      ],
      ['instanceId', 'bridge', 'merged', 'reviewKey'],
    )
  ) {
    return false;
  }

  const integration = value.integration;
  const bridge = value.bridge;

  return (
    typeof value.specId === 'string' &&
    SPEC_ID.test(value.specId) &&
    Array.isArray(value.occupants) &&
    value.occupants.length > 0 &&
    value.occupants.length <= 256 &&
    value.occupants.every((id) => typeof id === 'string' && SPEC_ID.test(id)) &&
    value.occupants.includes(value.specId) &&
    typeof value.workspaceId === 'string' &&
    OPERATION_ID_PATTERN.test(value.workspaceId) &&
    isText(value.root, 4096) &&
    (value.instanceId === undefined ||
      (typeof value.instanceId === 'string' && OPERATION_ID_PATTERN.test(value.instanceId))) &&
    typeof value.primary === 'boolean' &&
    isText(value.branch, 512) &&
    isObjectId(value.head) &&
    isRecord(integration) &&
    exactKeys(integration, ['branch', 'source', 'remote', 'commit'], ['remote']) &&
    isText(integration.branch, 512) &&
    (integration.source === 'pinned' ||
      integration.source === 'configured' ||
      integration.source === 'upstream') &&
    (integration.remote === undefined
      ? integration.source !== 'upstream'
      : isText(integration.remote, 512)) &&
    isObjectId(integration.commit) &&
    (value.base === 'git' || value.base === 'start-point') &&
    (value.base === 'start-point'
      ? bridge !== undefined && value.merged === undefined
      : value.merged === undefined || isMerged(value.merged)) &&
    (bridge === undefined ||
      (isRecord(bridge) &&
        exactKeys(bridge, ['commit', 'startCommit']) &&
        isObjectId(bridge.commit) &&
        isObjectId(bridge.startCommit))) &&
    isObjectId(value.mergeCommit) &&
    value.mergeCommit === (isRecord(bridge) ? bridge.commit : integration.commit) &&
    typeof value.configRevision === 'string' &&
    SHA256.test(value.configRevision) &&
    isCount(value.registryRevision, Number.MAX_SAFE_INTEGER) &&
    (value.reviewKey === undefined ||
      (typeof value.reviewKey === 'string' && SHA256.test(value.reviewKey)))
  );
}

function isMerged(value: unknown): boolean {
  return (
    isRecord(value) &&
    exactKeys(value, ['changes', 'takenBack'], ['takenBack']) &&
    Array.isArray(value.changes) &&
    value.changes.length > 0 &&
    value.changes.length <= BRANCH_UPDATE_MAX_MERGED &&
    value.changes.every(
      (change) =>
        isRecord(change) &&
        exactKeys(change, ['headCommit', 'mergeCommit']) &&
        isObjectId(change.headCommit) &&
        isObjectId(change.mergeCommit),
    ) &&
    (value.takenBack === undefined || value.takenBack === 'keep' || value.takenBack === 'remove')
  );
}

function isResolvers(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= BRANCH_UPDATE_MAX_RESOLVERS &&
    value.every(
      (record) =>
        isRecord(record) &&
        exactKeys(record, ['sessionId', 'recordedAt', 'agents', 'turnId'], ['turnId']) &&
        isText(record.sessionId, 256) &&
        (record.turnId === undefined || isText(record.turnId, 256)) &&
        isIsoInstant(record.recordedAt) &&
        Array.isArray(record.agents) &&
        record.agents.length <= BRANCH_UPDATE_MAX_RESOLVER_AGENTS &&
        record.agents.every(
          (agent) =>
            isRecord(agent) &&
            exactKeys(agent, ['provider', 'model'], ['model']) &&
            isText(agent.provider, 128) &&
            (agent.model === undefined || isText(agent.model, 256)),
        ),
    )
  );
}

function isFacts(value: unknown): boolean {
  return (
    isRecord(value) &&
    exactKeys(
      value,
      ['head', 'branch', 'mergeHead', 'unmerged', 'indexLocked', 'otherOperation'],
      ['head', 'branch', 'mergeHead', 'otherOperation'],
    ) &&
    (value.head === undefined || isObjectId(value.head)) &&
    (value.branch === undefined || isText(value.branch, 512)) &&
    (value.mergeHead === undefined || isObjectId(value.mergeHead)) &&
    isCount(value.unmerged, Number.MAX_SAFE_INTEGER) &&
    typeof value.indexLocked === 'boolean' &&
    (value.otherOperation === undefined || isText(value.otherOperation, 64))
  );
}

/**
 * Validates a current-format record against the operation id of its file name and the project;
 * anything else is `BRANCH_UPDATE_JOURNAL_CORRUPT` (fail closed). Pure.
 */
export function parseBranchUpdateJournal(
  context: BranchUpdateJournalContext,
  value: unknown,
  operationId: string,
): BranchUpdateJournal {
  if (
    !isRecord(value) ||
    !exactKeys(
      value,
      [
        'version',
        'projectId',
        'operationId',
        'stage',
        'plan',
        'resolvers',
        'createdAt',
        'updatedAt',
        'executor',
        'conflicts',
        'mergedIndexTree',
        'kept',
        'commit',
        'outcome',
        'sha',
        'reason',
        'facts',
        'settledAt',
      ],
      [
        'kept',
        'executor',
        'conflicts',
        'mergedIndexTree',
        'commit',
        'outcome',
        'sha',
        'reason',
        'facts',
        'settledAt',
      ],
    ) ||
    value.version !== BRANCH_UPDATE_JOURNAL_VERSION ||
    value.projectId !== context.project.projectId ||
    value.operationId !== operationId ||
    !OPERATION_ID_PATTERN.test(operationId) ||
    !isBranchUpdateStage(value.stage) ||
    !isPlan(value.plan) ||
    !isResolvers(value.resolvers) ||
    !isIsoInstant(value.createdAt) ||
    !isIsoInstant(value.updatedAt) ||
    (value.executor !== undefined && !isExecutorIdentity(value.executor)) ||
    (value.conflicts !== undefined && !isEvidence(value.conflicts, BRANCH_UPDATE_MAX_CONFLICTS)) ||
    (value.mergedIndexTree !== undefined && !isObjectId(value.mergedIndexTree)) ||
    (value.kept !== undefined && !isEvidence(value.kept, BRANCH_UPDATE_MAX_CONFLICTS)) ||
    (value.commit !== undefined &&
      !(
        isRecord(value.commit) &&
        exactKeys(value.commit, ['tree', 'included', 'accepted'], ['included', 'accepted']) &&
        isObjectId(value.commit.tree) &&
        (value.commit.included === undefined ||
          isEvidence(value.commit.included, BRANCH_UPDATE_MAX_INCLUDED)) &&
        (value.commit.accepted === undefined ||
          isEvidence(value.commit.accepted, BRANCH_UPDATE_MAX_CONFLICTS))
      )) ||
    (value.outcome !== undefined &&
      !(
        (value.stage === 'completed' &&
          (BRANCH_UPDATE_COMPLETED_OUTCOMES as readonly unknown[]).includes(value.outcome)) ||
        (value.stage === 'aborted' &&
          (BRANCH_UPDATE_ABORTED_OUTCOMES as readonly unknown[]).includes(value.outcome))
      )) ||
    (value.sha !== undefined && !isObjectId(value.sha)) ||
    (value.reason !== undefined && !isReason(value.reason)) ||
    (value.facts !== undefined && !isFacts(value.facts)) ||
    (value.settledAt !== undefined && !isIsoInstant(value.settledAt)) ||
    Buffer.byteLength(JSON.stringify(value), 'utf8') > BRANCH_UPDATE_JOURNAL_MAX_BYTES
  ) {
    throw invalidBranchUpdateJournal();
  }

  const journal = value as unknown as BranchUpdateJournal;
  if (!stateIsCoherent(journal)) {
    throw invalidBranchUpdateJournal();
  }

  return journal;
}

/** The fields a stage requires and forbids: a record that breaks them is not one this Engine wrote. */
function stateIsCoherent(journal: BranchUpdateJournal): boolean {
  const settled = journal.stage === 'completed' || journal.stage === 'aborted';
  if (
    settled !== (journal.settledAt !== undefined) ||
    settled !== (journal.outcome !== undefined)
  ) {
    return false;
  }

  if ((journal.stage === 'recovery-required') !== (journal.facts !== undefined)) {
    return false;
  }

  switch (journal.stage) {
    case 'reserved':
    case 'merge-initiated':
      return journal.conflicts === undefined && journal.commit === undefined;
    case 'merged-clean':
      return journal.mergedIndexTree !== undefined && journal.commit === undefined;
    case 'conflicts':
    case 'staging':
      return (
        journal.conflicts !== undefined &&
        journal.mergedIndexTree !== undefined &&
        journal.commit === undefined
      );
    case 'commit-initiated':
      return journal.commit !== undefined && journal.mergedIndexTree !== undefined;
    case 'abort-initiated':
      return journal.commit === undefined;
    case 'completed':
      return journal.outcome !== 'merged' || journal.sha !== undefined;
    case 'aborted':
    case 'recovery-required':
      return true;
  }
}
