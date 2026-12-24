import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import type { TaskContextEntry } from '../../../tasks/resource/model';
import type { ExecutionCatalogue } from '../../definitions/catalogue';
import {
  AGENT_CONTEXT_DOCUMENTS_MAX,
  AGENT_CONTEXT_INSTRUCTIONS_BYTES_MAX,
  AGENT_CONTEXT_REFERENCE_BYTES_MAX,
} from '../../limits';
import {
  SPEC,
  claude,
  fakeReferences,
  memoryDependencies,
  seedExecutionCatalogue,
  specification,
  startSpecification,
} from '../../operations/operations.test-support';
import type { ExecutionTask } from '../../state/model';
import { agentNote } from '../../state/store-contract.test-support';
import { compileAgentContext } from './compile';
import { fileFact } from './file-fact';
import { gatherAgentContext, type AgentContextSource } from './gather';
import { checkoutPathExists } from '../../checkout-paths';
import { readStepContext } from './read';
import type { ContextDocument, ContextEntryFact } from '../../operations/agent-step-context';

const file = (path: string, sha256 = 'a'.repeat(64), bytes = 10) => ({ path, bytes, sha256 });
const overview: TaskContextEntry = {
  kind: 'specification-document',
  id: 'overview',
  required: true,
};
const fact = (entry: TaskContextEntry, path?: string): ContextEntryFact => ({
  entry,
  found: path ? { file: file(path) } : {},
});
const document: ContextDocument = {
  id: 'overview',
  type: 'overview',
  title: 'Overview',
  path: 'specs/a/b/overview.md',
  revision: 'r',
  templateOnly: true,
};
const base = { documents: [document], documentTypes: [] };

describe('compileAgentContext', () => {
  it('keeps the declared order, inlines only instructions and digests the resolved list', () => {
    const entries: ContextEntryFact[] = [
      fact({ kind: 'path', path: 'src/z.ts', required: true }, 'src/z.ts'),
      fact({ kind: 'instructions', text: 'Be brief.', required: false }),
      fact(overview, document.path),
      fact({ kind: 'project-document', id: 'a.b', required: false }),
    ];
    const context = compileAgentContext({ ...base, taskId: 't', entries });

    expect(context.taskContext?.entries).toEqual([
      {
        kind: 'path',
        ref: 'src/z.ts',
        path: 'src/z.ts',
        bytes: 10,
        sha256: 'a'.repeat(64),
        required: true,
      },
      { kind: 'instructions', text: 'Be brief.', required: false },
      {
        kind: 'specification-document',
        ref: 'overview',
        path: document.path,
        bytes: 10,
        sha256: 'a'.repeat(64),
        required: true,
      },
      { kind: 'project-document', ref: 'a.b', required: false },
    ]);
    expect(compileAgentContext({ ...base, taskId: 't', entries }).taskContext?.digest).toBe(
      context.taskContext?.digest,
    );
    const changed = [
      { entry: entries[0]!.entry, found: { file: file('src/z.ts', 'b'.repeat(64)) } },
      ...entries.slice(1),
    ];
    expect(
      compileAgentContext({ ...base, taskId: 't', entries: changed }).taskContext?.digest,
    ).not.toBe(context.taskContext?.digest);
  });

  it('marks an optional reference that does not resolve and refuses a required one (B7)', () => {
    const optional = compileAgentContext({
      ...base,
      taskId: 't',
      entries: [{ entry: { ...overview, required: false } }],
    });
    expect(optional.taskContext?.entries).toEqual([
      { kind: 'specification-document', ref: 'overview', required: false, missing: true },
    ]);

    const required = () =>
      compileAgentContext({
        ...base,
        taskId: 't',
        entries: [{ entry: { kind: 'specification-document', id: 'overviw', required: true } }],
      });
    expect(required).toThrow(/WORKFLOW_TASK_CONTEXT_UNRESOLVED|specification-document "overviw"/u);
    expect(required).toThrow(
      /field "id" takes a document id registered in the Specification, such as "overview"/u,
    );
  });

  it('references a section by its lines and digests its bytes, not where it lies', () => {
    const entry: TaskContextEntry = { ...overview, section: 'policy-resolution' };
    const at = (startLine: number, sha256 = 'c'.repeat(64)): ContextEntryFact => ({
      entry,
      found: {
        file: {
          path: document.path,
          bytes: 40,
          sha256,
          section: { id: 'architecture/policy-resolution', startLine, endLine: startLine + 3 },
        },
      },
    });
    const context = compileAgentContext({ ...base, taskId: 't', entries: [at(5)] });

    expect(context.taskContext?.entries).toEqual([
      {
        kind: 'specification-document',
        ref: 'overview',
        path: document.path,
        section: 'architecture/policy-resolution',
        startLine: 5,
        endLine: 8,
        bytes: 40,
        sha256: 'c'.repeat(64),
        required: true,
      },
    ]);
    const digest = (fact: ContextEntryFact) =>
      compileAgentContext({ ...base, taskId: 't', entries: [fact] }).taskContext?.digest;
    expect(digest(at(9))).toBe(context.taskContext?.digest);
    expect(digest(at(5, 'd'.repeat(64)))).not.toBe(context.taskContext?.digest);
  });

  it('refuses a required section that does not resolve, naming the candidates', () => {
    const compile = (required: boolean) =>
      compileAgentContext({
        ...base,
        taskId: 't',
        entries: [
          {
            entry: { ...overview, section: 'storage', required },
            sectionIssue: {
              reason: 'ambiguous',
              candidates: ['architecture/storage', 'architecture/storage~2'],
            },
          },
        ],
      });

    expect(() => compile(true)).toThrow(
      /overview#storage": section-ambiguous; .*architecture\/storage, architecture\/storage~2/u,
    );
    expect(compile(false).taskContext?.entries).toEqual([
      {
        kind: 'specification-document',
        ref: 'overview',
        section: 'storage',
        required: false,
        missing: true,
      },
    ]);
  });

  it('keeps the declared id of an optional section that does not resolve, in the brief and digest', () => {
    const missing = (section: string): ContextEntryFact => ({
      entry: { ...overview, section, required: false },
      sectionIssue: { reason: 'not-found', candidates: ['architecture'] },
    });
    const compile = (...sections: string[]) =>
      compileAgentContext({ ...base, taskId: 't', entries: sections.map(missing) }).taskContext;

    expect(compile('policy-resolution', 'storage')?.entries).toEqual([
      {
        kind: 'specification-document',
        ref: 'overview',
        section: 'policy-resolution',
        required: false,
        missing: true,
      },
      {
        kind: 'specification-document',
        ref: 'overview',
        section: 'storage',
        required: false,
        missing: true,
      },
    ]);
    expect(compile('policy-resolution')?.digest).not.toBe(compile('storage')?.digest);
  });

  it('names the field and the accepted form of each reference kind (B7)', () => {
    const message = (entry: TaskContextEntry): string => {
      try {
        compileAgentContext({ ...base, taskId: 't', entries: [{ entry }] });
      } catch (error) {
        return (error as Error).message;
      }

      return '';
    };

    expect(message({ kind: 'path', path: '/abs', required: true })).toContain('field "path"');
    expect(message({ kind: 'project-document', id: 'x', required: true })).toContain(
      'project-doc:<id>',
    );
    expect(message({ kind: 'task-document', id: 'x', required: true })).toContain('task-doc:task');
  });

  it('refuses a context over a budget instead of cutting it', () => {
    const many = Array.from({ length: AGENT_CONTEXT_DOCUMENTS_MAX + 1 }, () => document);
    expect(() => compileAgentContext({ documents: many, documentTypes: [] })).toThrow(/budget/u);

    const long = 'x'.repeat(AGENT_CONTEXT_INSTRUCTIONS_BYTES_MAX + 1);
    expect(() =>
      compileAgentContext({
        ...base,
        taskId: 't',
        entries: [fact({ kind: 'instructions', text: long, required: true })],
      }),
    ).toThrow(/inline instructions/u);

    expect(() =>
      compileAgentContext({
        ...base,
        taskId: 't',
        entries: [
          {
            entry: overview,
            found: { file: { path: document.path, bytes: AGENT_CONTEXT_REFERENCE_BYTES_MAX + 1 } },
          },
        ],
      }),
    ).toThrow(/overview/u);
  });
});

describe('agent context of a step', () => {
  let catalogue: ExecutionCatalogue;
  beforeAll(async () => {
    catalogue = await seedExecutionCatalogue();
  });

  const source: AgentContextSource = {
    documents: () => Promise.resolve([document]),
    catalogue: () =>
      Promise.resolve({
        documentTypes: [
          {
            id: 'decisions',
            title: 'Decisions',
            useWhen: 'x',
            instructions: 'Record.',
            defaultFilename: 'decisions.md',
          },
        ],
      }),
    documentFile: () => Promise.resolve(file(document.path)),
    checkoutFile: () => Promise.resolve(undefined),
    singleFile: () => Promise.resolve(undefined),
    singleFileText: () => Promise.resolve(undefined),
    committedText: () => Promise.resolve(undefined),
    committedInstructions: () => Promise.resolve(undefined),
    attemptCommits: () => Promise.resolve(new Map()),
  };

  it('reads the context of the active attempt, read-only', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies, claude);
    const applied = dependencies.store.applied.length;
    const context = await readStepContext(dependencies, source, specification);

    expect(context).toMatchObject({
      attempt: 1,
      agent: { documents: [{ id: 'overview' }], documentTypes: [{ id: 'decisions' }] },
    });
    expect(dependencies.store.applied).toHaveLength(applied);
    expect(context.notes).toBeUndefined();
  });

  it('carries the open agent notes of the subject in the step context', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies, claude);
    const note = agentNote('0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d', '2026-12-10T08:00:00.000Z');
    await dependencies.store.apply(SPEC, { notes: [note] });

    const context = await readStepContext(dependencies, source, specification);

    expect(context.notes).toEqual({
      open: [{ note, status: 'open', target: {} }],
      openTotal: 1,
      resolved: [],
      resolvedTotal: 0,
      resolvedOmitted: [],
    });
  });

  it('names the note files that do not read back, also when no note applies', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies, claude);
    const unreadable = [{ noteId: 'n', path: 'notes/n.yaml', reason: 'It is not YAML.' }];
    const readNotes = dependencies.store.readNotes.bind(dependencies.store);
    dependencies.store.readNotes = async (specId) => ({ ...(await readNotes(specId)), unreadable });

    expect((await readStepContext(dependencies, source, specification)).notes).toEqual({
      open: [],
      openTotal: 0,
      resolved: [],
      resolvedTotal: 0,
      resolvedOmitted: [],
      unreadable,
    });
  });

  it('resolves the default context of a Task: its documents, then the overview', async () => {
    const references = fakeReferences();
    const task = {
      specId: SPEC,
      taskId: 't',
      documents: [{ id: 'task', path: 'task.md', type: 'task' }],
    } as unknown as ExecutionTask;
    const context = await gatherAgentContext(
      { references },
      source,
      { kind: 'task', specId: SPEC, taskId: 't' },
      task,
    );

    expect(
      context.taskContext?.entries.map((entry) =>
        entry.kind === 'instructions' ? entry.kind : entry.ref,
      ),
    ).toEqual(['task', 'overview']);
  });

  it('hashes a project document by the file its documentation names, so it enters the digest', async () => {
    const references = {
      ...fakeReferences(),
      projectDocumentPath: () => Promise.resolve('docs/guide.md'),
    };
    const task = {
      specId: SPEC,
      taskId: 't',
      documents: [{ id: 'task', path: 'task.md', type: 'task' }],
      context: [
        { kind: 'project-document', id: 'architecture.workflow.workflow-kernel', required: true },
      ],
    } as unknown as ExecutionTask;
    const digest = async (sha256: string) =>
      (
        await gatherAgentContext(
          { references },
          {
            ...source,
            checkoutFile: (_specId, path) =>
              Promise.resolve(path === 'docs/guide.md' ? file(path, sha256) : undefined),
          },
          { kind: 'task', specId: SPEC, taskId: 't' },
          task,
        )
      ).taskContext;

    const first = await digest('c'.repeat(64));
    expect(first?.entries[1]).toEqual({
      kind: 'project-document',
      ref: 'architecture.workflow.workflow-kernel',
      path: 'docs/guide.md',
      bytes: 10,
      sha256: 'c'.repeat(64),
      required: true,
    });
    expect((await digest('d'.repeat(64)))?.digest).not.toBe(first?.digest);
  });

  it('resolves task.md first in an explicit list that leaves it out, so a change of it changes the digest (#359)', async () => {
    const references = fakeReferences();
    const task = {
      specId: SPEC,
      taskId: 't',
      documents: [{ id: 'task', path: 'task.md', type: 'task' }],
      context: [{ kind: 'path', path: 'packages/specflow-engine/src', required: false }],
    } as unknown as ExecutionTask;
    const taskFile = 'specs/a/b/tasks/t/task.md';
    const read = async (sha256: string) =>
      (
        await gatherAgentContext(
          { references },
          {
            ...source,
            documentFile: (scope, id) =>
              Promise.resolve(
                scope.kind === 'task' && id === 'task' ? file(taskFile, sha256) : undefined,
              ),
            checkoutFile: (_specId, path) => Promise.resolve(file(path)),
          },
          { kind: 'task', specId: SPEC, taskId: 't' },
          task,
        )
      ).taskContext;

    const first = await read('c'.repeat(64));
    expect(first?.entries[0]).toEqual({
      kind: 'task-document',
      ref: 'task',
      path: taskFile,
      bytes: 10,
      sha256: 'c'.repeat(64),
      required: true,
    });
    expect(first?.entries.map((entry) => entry.kind)).toEqual(['task-document', 'path']);
    expect(first?.entries[1]).toEqual({
      kind: 'path',
      ref: 'packages/specflow-engine/src',
      required: false,
    });
    expect((await read('d'.repeat(64)))?.digest).not.toBe(first?.digest);
  });

  it('validates repository path references without hashing contents so source edits do not change contextDigest', async () => {
    const references = fakeReferences();
    const task = {
      specId: SPEC,
      taskId: 't',
      documents: [{ id: 'task', path: 'task.md', type: 'task' }],
      context: [
        { kind: 'path', path: 'src/large-module', required: true },
        { kind: 'path', path: 'src/missing-optional', required: false },
      ],
    } as unknown as ExecutionTask;
    let checkoutFileCalls = 0;
    const checkoutFile = () => {
      checkoutFileCalls += 1;

      return Promise.resolve(undefined);
    };

    const compiled = (
      await gatherAgentContext(
        {
          references: {
            ...references,
            path: (_specId, path) => Promise.resolve(path === 'src/large-module'),
          },
        },
        { ...source, checkoutFile },
        { kind: 'task', specId: SPEC, taskId: 't' },
        task,
      )
    ).taskContext;

    expect(checkoutFileCalls).toBe(0);
    expect(compiled?.entries).toEqual([
      {
        kind: 'task-document',
        ref: 'task',
        path: 'specs/a/b/overview.md',
        bytes: 10,
        sha256: 'a'.repeat(64),
        required: true,
      },
      { kind: 'path', ref: 'src/large-module', required: true },
      { kind: 'path', ref: 'src/missing-optional', required: false, missing: true },
    ]);
  });

  it('keeps contextDigest stable across source file edits on disk while invalidating on process document edits', async () => {
    const root = await mkdtemp(join(tmpdir(), 'context-sep-'));
    try {
      await mkdir(join(root, 'src'), { recursive: true });
      await mkdir(join(root, 'docs'), { recursive: true });
      await writeFile(join(root, 'src', 'app.ts'), 'export const v = 1;\n', 'utf8');
      await writeFile(join(root, 'docs', 'task.md'), '# Task\nInitial scope.\n', 'utf8');

      const task = {
        specId: SPEC,
        taskId: 't',
        documents: [{ id: 'task', path: 'docs/task.md', type: 'task' }],
        context: [{ kind: 'path', path: 'src', required: true }],
      } as unknown as ExecutionTask;
      const diskSource: AgentContextSource = {
        ...source,
        documentFile: (_scope, id, budget) =>
          id === 'task' ? fileFact(root, 'docs/task.md', budget) : Promise.resolve(undefined),
      };
      const diskRefs = {
        ...fakeReferences(),
        path: (_specId: string, path: string) => checkoutPathExists(root, path),
      };
      const readDigest = async () =>
        (
          await gatherAgentContext(
            { references: diskRefs },
            diskSource,
            { kind: 'task', specId: SPEC, taskId: 't' },
            task,
          )
        ).taskContext?.digest;

      const before = await readDigest();
      await writeFile(join(root, 'src', 'app.ts'), 'export const v = 2;\n', 'utf8');
      expect(await readDigest()).toBe(before);

      await writeFile(join(root, 'docs', 'task.md'), '# Task\nUpdated scope.\n', 'utf8');
      expect(await readDigest()).not.toBe(before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
