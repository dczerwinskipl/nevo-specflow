// Integration (real project and files, no Git): the documents an agent's finish hands over, written
// by the Engine's document writer. The attempt itself is in memory; every finish repeats or changes
// what an earlier one handed over.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { applyDocumentChange } from '../../src/specs/documents/api';
import { readRegisteredDocumentsOfType } from '../../src/specs/documents/document-reader';
import { readDocumentPictures } from '../../src/specs/documents/open';
import { readSpecificationDocumentTree } from '../../src/specs/documents/reading';
import { WriterInterrupted } from '../../src/specs/documents/write/file-effects';
import type { OwnedExecution } from '../../src/specs/durable';
import { memoryAgentDependencies } from '../../src/workflow/agent/memory.test-support';
import { engineFinishDocuments } from '../../src/workflow/agent/proposal/engine-documents';
import {
  proposeAgentFinishWithDocuments,
  type FinishDocument,
  type FinishDocumentsChange,
} from '../../src/workflow/agent/proposal/with-documents';
import {
  admitWorkspaceExecution,
  markWorkspaceExecutionDispatched,
  type WorkspaceExecutionIntent,
} from '../../src/execution';
import { startAgentAttempt } from '../../src/workflow/agent/start';
import {
  seedExecutionCatalogue,
  specification,
} from '../../src/workflow/operations/operations.test-support';
import type { AgentActor } from '../../src/workflow/state/model';
import { failure, removeTrackedRoots } from '../support/documents-fixture';
import { activeJournals, writableProject } from '../support/document-writes';
import { useSlowGitTestTimeouts } from '../support/platform';

useSlowGitTestTimeouts();
afterEach(removeTrackedRoots);

const ATTEMPT_ID = randomUUID();
const INVOCATION = randomUUID();
const PATH = 'mocks/a.md';
const agent: AgentActor = {
  class: 'agent',
  details: { archetype: 'spec-writer', provider: 'claude', sessionId: randomUUID() },
};

const version = (number: number): FinishDocument => ({
  reference: `thing@${String(number)}=${PATH}:mock`,
  path: PATH,
  type: 'mock',
  content: Buffer.from(`version ${String(number)}`),
  origin: { ref: `thing@${String(number)}`, sessionId: '20000000-0000-4000-8000-000000000001' },
});

async function startedAttempt() {
  const project = await writableProject({ notes: 1 });
  const memory = memoryAgentDependencies(await seedExecutionCatalogue(), ATTEMPT_ID);
  const port = engineFinishDocuments(project.engine);
  // The attempt in memory has a Specification of its own; the documents are the project's.
  const here = (change: FinishDocumentsChange): FinishDocumentsChange => ({
    ...change,
    scope: { kind: 'specification', specId: project.specId },
  });
  const dependencies = {
    ...memory.dependencies,
    finishDocuments: {
      completeOpen: (owned: OwnedExecution) => port.completeOpen(owned),
      plan: (change: FinishDocumentsChange) => port.plan(here(change)),
      write: (change: FinishDocumentsChange) => port.write(here(change)),
    },
  };
  await startAgentAttempt(dependencies, {
    subject: specification,
    archetype: 'feature',
    actor: agent,
    expected: { step: 'requirements' },
    workspaceId: project.workspaceId,
    turn: { invocationId: INVOCATION, turnId: 'turn-1' },
  });

  // The running Turn's claim, which admits its document writes.
  const intent: WorkspaceExecutionIntent = {
    operationId: INVOCATION,
    ownerId: agent.details.sessionId!,
    binding: 'a'.repeat(64),
  };
  const target = { workspaceId: project.workspaceId, specId: project.specId };
  await admitWorkspaceExecution(project.engine, intent, target);
  await markWorkspaceExecutionDispatched(project.engine, intent, target);
  const owned = { ownedExecution: { operationId: INVOCATION, actor: agent } };

  return {
    owned,
    project,
    file: join(project.dir, PATH),
    document: async () =>
      (await readSpecificationDocumentTree(project.engine, project.specId)).documents.find(
        (document) => document.path === PATH,
      ),
    finish: async (document: FinishDocument) => {
      const result = await proposeAgentFinishWithDocuments(dependencies, {
        turn: {
          attemptId: ATTEMPT_ID,
          invocationId: INVOCATION,
          actor: agent,
          subject: specification,
          step: 'requirements',
          attempt: 1,
        },
        input: { artifacts: [document.reference] },
        documents: [document],
      });

      return result.documents[0]?.outcome;
    },
  };
}

describe('a document handed over again', () => {
  it('has the version of the last finish, whichever came before', async () => {
    const { finish, file, document } = await startedAttempt();

    for (const [number, outcome] of [
      [1, 'created'],
      // The answer was lost: the same finish again has nothing to write.
      [1, 'unchanged'],
      [2, 'replaced'],
      [1, 'replaced'],
      [2, 'replaced'],
    ] as const) {
      expect(await finish(version(number))).toBe(outcome);
      expect(await readFile(file, 'utf8')).toBe(`version ${String(number)}`);
      expect(await document()).toMatchObject({ origin: { ref: `thing@${String(number)}` } });
    }
  });

  it('brings its files along, and takes away those it does not use any more', async () => {
    const { finish, project } = await startedAttempt();
    const { origin } = version(1);
    const photo = (name: string) => ({
      path: `mocks/a-photos/${name}.jpg`,
      content: Buffer.from(name),
      origin,
    });
    const there = (name: string) => existsSync(join(project.dir, photo(name).path));

    expect(await finish({ ...version(1), files: [photo('one'), photo('two')] })).toBe('created');
    expect([there('one'), there('two')]).toEqual([true, true]);
    const ref = { kind: 'specification', specId: project.specId } as const;
    expect(await readRegisteredDocumentsOfType(project.engine, ref, 'mock')).toHaveLength(1);
    const paths = ['mocks/a-photos/one.jpg', 'mocks/a.md', '../a.jpg', 'mocks/none.jpg'];
    const pictures = await readDocumentPictures(project.engine, ref, paths, 3);
    expect([...pictures]).toEqual([
      [paths[0], { mediaType: 'image/jpeg', data: Buffer.from('one') }],
    ]);
    // One that does not fit any more is left out; the page is shown without it.
    expect(await readDocumentPictures(project.engine, ref, paths, 2)).toEqual(new Map());

    expect(await finish({ ...version(2), files: [photo('two')] })).toBe('replaced');
    expect([there('one'), there('two')]).toEqual([false, true]);
  });

  it('comes back after it was changed or deleted in between', async () => {
    const { owned, project, finish, file, document } = await startedAttempt();
    await finish(version(1));
    const written = await document();
    const target = { documentId: written!.id, expectedRevision: written!.revision };
    await applyDocumentChange(
      project.engine,
      project.specId,
      randomUUID(),
      { action: 'save', content: 'edited', ...target },
      owned,
    );

    expect(await finish(version(1))).toBe('replaced');
    expect(await readFile(file, 'utf8')).toBe('version 1');

    await applyDocumentChange(
      project.engine,
      project.specId,
      randomUUID(),
      {
        action: 'delete',
        target: { kind: 'document', documentId: target.documentId },
        expectedRevision: target.expectedRevision,
      },
      owned,
    );
    expect(existsSync(file)).toBe(false);
    expect(await finish(version(1))).toBe('created');
    expect(await readFile(file, 'utf8')).toBe('version 1');
  });

  it('completes a write of the same Turn that stopped half way', async () => {
    const { owned, project, finish, file, document } = await startedAttempt();
    const { reference: _reference, ...entry } = version(1);
    const interrupted = await failure(
      applyDocumentChange(
        project.engine,
        project.specId,
        randomUUID(),
        { action: 'put', documents: [entry] },
        {
          ...owned,
          hooks: {
            // The file is there and not registered.
            onPathEffect: ({ path }) =>
              path.endsWith('specification.yaml')
                ? Promise.reject(new WriterInterrupted('registry'))
                : Promise.resolve(),
          },
        },
      ),
    );
    expect(interrupted).toBeInstanceOf(WriterInterrupted);
    expect(existsSync(file)).toBe(true);
    expect(await activeJournals(project.engine)).toHaveLength(1);

    expect(await finish(version(2))).toBe('replaced');
    expect(await readFile(file, 'utf8')).toBe('version 2');
    expect(await document()).toMatchObject({ type: 'mock', origin: { ref: 'thing@2' } });
    expect(await activeJournals(project.engine)).toEqual([]);
  });
});
