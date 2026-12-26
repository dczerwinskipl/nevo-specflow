import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../../definitions/shipped-registry';
import { loadDefinitions } from '../../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../../specs/definitions/test-support';
import { DocumentError } from '../../../specs/document-rules/errors';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../../definitions/catalogue';
import { seedDefinitionFiles, specification } from '../../operations/operations.test-support';
import type { AgentActor } from '../../state/model';
import type { AgentAttemptDependencies } from '../dependencies';
import { memoryAgentDependencies } from '../memory.test-support';
import { startAgentAttempt } from '../start';
import type { AgentTurnIdentity } from './propose';
import {
  proposeAgentFinishWithDocuments,
  type FinishDocument,
  type FinishDocumentsChange,
  type FinishDocumentsPort,
} from './with-documents';

/** The seed Specification workflow whose first step needs a `note` with a "Decision" section. */
let gated: ExecutionCatalogue;

beforeAll(async () => {
  const files = await seedDefinitionFiles();
  const path = 'workflow/specification-standard.yaml';
  const purpose =
    '    purpose: A shared, owner-confirmed picture of the goal, scope and acceptance.\n';
  files[path] = (files[path] ?? '').replace(
    purpose,
    `${purpose}    exitGates:\n      - type: document\n        documentType: note\n        requiredSections: [Decision]\n`,
  );
  const loaded = await loadDefinitions(
    new MemoryDefinitionSource(files),
    createDefaultDefinitionRegistry(),
  );
  expect([...(loaded.invalid.get('workflow') ?? [])]).toEqual([]);
  gated = resolveExecutionCatalogue(loaded);
});

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const OPERATION = '4c3f9d85-9d76-4f88-8a6b-4eadb05cbf04';
const DIRECTORY = 'specs/active/a';
const writer: AgentActor = {
  class: 'agent',
  details: { archetype: 'spec-writer', provider: 'claude', sessionId: 'session-a' },
};
const turn: AgentTurnIdentity = {
  attemptId: ATTEMPT_ID,
  invocationId: INVOCATION,
  actor: writer,
  subject: specification,
  step: 'requirements',
  attempt: 1,
};

const handedOver = (text: string, version = 1): FinishDocument => ({
  reference: `thing@${String(version)}=note.md:note`,
  path: 'note.md',
  type: 'note',
  content: Buffer.from(text),
  origin: { ref: `thing@${String(version)}`, sessionId: 'session-a' },
});

/** A started attempt whose document writer keeps the documents in the registry the gates read. */
async function started() {
  const memory = memoryAgentDependencies(gated, ATTEMPT_ID);
  const registry = memory.workflow.references.gateDocuments;
  const changes: FinishDocumentsChange[] = [];
  const documentsOf = (change: FinishDocumentsChange) =>
    change.documents.map(({ path, type, content }) => ({
      id: path,
      type: type!,
      present: true,
      text: Buffer.from(content).toString('utf8'),
    }));
  const port: FinishDocumentsPort = {
    plan(change) {
      memory.events.push('plan');

      return Promise.resolve({ directory: DIRECTORY, documents: documentsOf(change) });
    },
    write(change) {
      memory.events.push('write');
      changes.push(change);
      const written = documentsOf(change).map((document) => {
        const at = registry.findIndex((candidate) => candidate.id === document.id);
        registry.splice(at === -1 ? registry.length : at, 1, document);

        return { path: document.id, type: document.type, replaced: at !== -1 };
      });

      return Promise.resolve(written);
    },
  };
  const dependencies: AgentAttemptDependencies = { ...memory.dependencies, finishDocuments: port };
  await startAgentAttempt(dependencies, {
    subject: specification,
    archetype: 'feature',
    actor: writer,
    expected: { step: 'requirements' },
    workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
    turn: { invocationId: INVOCATION, turnId: 'turn-1' },
  });
  memory.events.length = 0;
  const finish = (documents: readonly FinishDocument[], artifacts?: readonly string[]) =>
    proposeAgentFinishWithDocuments(dependencies, {
      turn,
      input: { artifacts: [...(artifacts ?? documents.map((entry) => entry.reference))] },
      operationId: OPERATION,
      documents,
    });

  return { ...memory, port, changes, finish };
}

describe('an agent finish that hands documents over', () => {
  it('writes them after the finish was judged, and records it after they were written', async () => {
    const { finish, events, changes } = await started();
    const document = handedOver('# Note\n\n## Decision\n\nYes.\n');

    const result = await finish([document], ['https://example.test/1', document.reference]);

    // The gate is met only by the document handed over.
    expect(events).toEqual(['plan', 'lock', 'unlock', 'write', 'lock', 'journal', 'unlock']);
    expect(result).toMatchObject({
      kind: 'recorded',
      documents: [{ path: 'note.md', type: 'note', replaced: false }],
      proposal: { input: { artifacts: ['https://example.test/1', `${DIRECTORY}/note.md`] } },
    });
    const { reference: _reference, ...entry } = document;
    expect(changes).toEqual([
      {
        scope: specification,
        operationId: OPERATION,
        documents: [entry],
        ownedExecution: { operationId: INVOCATION, actor: writer },
      },
    ]);
  });

  it('writes nothing when a gate refuses the finish, and says so', async () => {
    const { finish, events, journal } = await started();

    await expect(finish([handedOver('# Note\n')])).rejects.toMatchObject({
      code: 'WORKFLOW_GATE_UNSATISFIED',
      message: expect.stringMatching(/ Nothing was written\.$/u) as string,
    });
    expect(events).toEqual(['plan', 'lock', 'unlock']);
    expect((await journal.read(ATTEMPT_ID))?.proposal).toBeUndefined();
  });

  it('writes nothing when the documents themselves are refused', async () => {
    const { finish, events, port } = await started();
    port.plan = () => Promise.reject(new DocumentError('DOCUMENT_PATH_INVALID', 'No.'));

    await expect(finish([handedOver('# Note\n')])).rejects.toMatchObject({
      code: 'DOCUMENT_PATH_INVALID',
      message: 'No. Nothing was written.',
    });
    expect(events).toEqual([]);
  });

  it('answers the same finish again, and judges a new version of the same path', async () => {
    const { finish, events } = await started();
    const document = handedOver('## Decision\n');
    await finish([document]);

    expect(await finish([document])).toMatchObject({ kind: 'replayed' });

    // The result would record the same path, yet the new content no longer meets the gate.
    events.length = 0;
    await expect(finish([handedOver('Nothing decided.', 2)])).rejects.toMatchObject({
      code: 'WORKFLOW_GATE_UNSATISFIED',
    });
    expect(events).not.toContain('write');
  });

  it('tells the agent that its finish may bring the missing document along', async () => {
    const { finish, events } = await started();

    await expect(finish([])).rejects.toMatchObject({
      message: expect.stringContaining(
        'or hand an artifact over with the finish (`--artifact <id>@<version>=<path>:note`).',
      ) as string,
    });
    expect(events).toEqual(['lock', 'unlock']);
  });
});
