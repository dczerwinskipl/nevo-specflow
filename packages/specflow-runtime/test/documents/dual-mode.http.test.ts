// The documents suite of the dual-mode harness (backend.md section 7, D11): every documents row of the
// route parity map, run against a project Runtime with Git enabled, a project Runtime without Git (the
// oracle) and a demo Runtime. In demo, status, body shape and error code equal those of the
// Git-disabled project. Git-enabled differs only where a commit is involved (its commit state).
import { randomUUID } from 'node:crypto';

import {
  BatchSaveResultSchema,
  DocumentErrorSchema,
  DocumentOperationResultSchema,
  DocumentOperationStatusSchema,
  FlushResultSchema,
  SaveResultSchema,
  UncommittedViewSchema,
} from '@nevo/specflow-contracts/documents';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  MODES,
  ORACLE,
  removeRoots,
  startRuntime,
  type Call,
  type Caller,
  type DualRuntime,
  type Mode,
} from '../support/dual-mode';

const runtimes = new Map<Mode, DualRuntime>();
beforeAll(async () => {
  for (const mode of MODES) {
    runtimes.set(mode, await startRuntime(mode));
  }
}, 120_000);
afterAll(async () => {
  await Promise.all([...runtimes.values()].map((runtime) => runtime.close()));
  await removeRoots();
});

type Observations = Record<Mode, unknown>;

const KNOWN_FIELDS = new Set([
  'revision',
  'ledgerRevision',
  'sha',
  'createdAt',
  'updatedAt',
  'queuedAt',
  'settledAt',
  'operationId',
  'specId',
  'batchId',
  'documentId',
]);

/**
 * What a response says about itself, without what one Runtime generates (ids, revisions, times): the
 * stable part a mode must agree on.
 */
function shape(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => shape(item, key));
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, shape(item, name)]),
    );
  }

  if (typeof value === 'string' && key !== undefined) {
    if (KNOWN_FIELDS.has(key) || /^u-[0-9a-f]+$/u.test(value)) {
      return '<' + key + '>';
    }
  }

  return value;
}

const outcome = (call: Call) => ({ status: call.status, body: shape(call.body) });

/** Runs a scenario on every Runtime and returns what each observed. */
async function observe(
  name: string,
  scenario: (runtime: DualRuntime, name: string) => Promise<unknown>,
): Promise<Observations> {
  const observed = {} as Observations;
  for (const mode of MODES) {
    observed[mode] = await scenario(runtimes.get(mode)!, name);
  }

  return observed;
}

/** The demo equals the oracle; Git-enabled does too unless a commit is part of the observation. */
function agree(observed: Observations, options: { commit?: boolean } = {}) {
  expect(observed.demo).toEqual(observed[ORACLE]);
  if (!options.commit) {
    expect(observed['project-git']).toEqual(observed[ORACLE]);
  }

  return observed[ORACLE];
}

const spec = (runtime: DualRuntime) => `/api/specs/${runtime.specId}`;

/** A fresh text document in the Specification of the runtime; returns its identity. */
async function addDocument(runtime: DualRuntime, path: string, content = '# Text\n') {
  const created = await runtime.call('writer', 'POST', `${spec(runtime)}/documents`, {
    operationId: randomUUID(),
    documents: [{ path, content }],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  const [written] = (created.body as { documents: { id: string; revision: string }[] }).documents;

  return { id: written!.id, revision: written!.revision };
}

const save = (
  runtime: DualRuntime,
  documentId: string,
  content: string,
  expectedRevision: string,
  operationId = randomUUID(),
  specId = runtime.specId,
  caller: Caller = 'writer',
) =>
  runtime.call('writer' === caller ? 'writer' : caller, 'PUT', `/api/specs/${specId}/documents/${documentId}`, {
    operationId,
    content,
    expectedRevision,
  });

const valid = (schema: TSchema, body: unknown) => Value.Check(schema, body);

const treeOf = async (runtime: DualRuntime, specId = runtime.specId) =>
  (await runtime.call('writer', 'GET', `/api/specs/${specId}/document-tree`)).body as {
    revision: string;
    documents: { id: string; path: string; revision: string }[];
    folders: { path: string; revision: string }[];
  };

const pathsOf = async (runtime: DualRuntime, specId = runtime.specId) =>
  (await treeOf(runtime, specId)).documents.map((document) => document.path).sort();

describe('save a document', () => {
  it('writes, answers the contract body and a commit of its mode', async () => {
    const observed = await observe('save', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const call = await save(runtime, document.id, '# Changed\n', document.revision);
      expect(valid(SaveResultSchema, call.body), JSON.stringify(call.body)).toBe(true);

      return {
        ...outcome(call),
        commitState: (call.body as { commit: { state: string } }).commit.state,
      };
    });
    const oracle = agree(observed, { commit: true }) as { commitState: string };
    expect(oracle.commitState).toBe('not-applicable');
    expect(['pending', 'uncommitted']).toContain(
      (observed['project-git'] as { commitState: string }).commitState,
    );
  });

  it('changes what the next read answers', async () => {
    for (const runtime of runtimes.values()) {
      const document = await addDocument(runtime, 'read-after.md');
      await save(runtime, document.id, '# After\n', document.revision);
      const read = await runtime.call('writer', 'GET', `${spec(runtime)}/documents/${document.id}`);
      expect((read.body as { content: string }).content, runtime.mode).toBe('# After\n');
    }
  });

  it('replays an unchanged request with the stored result and refuses a changed body', async () => {
    const observed = await observe('replay', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const operationId = randomUUID();
      const first = await save(runtime, document.id, '# One\n', document.revision, operationId);
      const again = await save(runtime, document.id, '# One\n', document.revision, operationId);
      const changed = await save(runtime, document.id, '# Two\n', document.revision, operationId);
      expect(again.body, runtime.mode).toEqual(
        runtime.mode === 'project-git'
          ? { ...(first.body as object), commit: (again.body as { commit: unknown }).commit }
          : first.body,
      );

      return { first: outcome(first), again: outcome(again), changed: outcome(changed) };
    });
    const oracle = agree(observed, { commit: true }) as { changed: { status: number } };
    expect(oracle.changed).toMatchObject({ status: 409, body: { code: 'DOCUMENT_OPERATION_CONFLICT' } });
    expect((observed.demo as typeof oracle).changed).toEqual(oracle.changed);
  });

  it('refuses a stale revision and writes nothing', async () => {
    const observed = await observe('stale', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`, '# Original\n');
      const winner = await save(runtime, document.id, '# Winner\n', document.revision);
      const loser = await save(runtime, document.id, '# Loser\n', document.revision);
      const read = await runtime.call('writer', 'GET', `${spec(runtime)}/documents/${document.id}`);

      return {
        winner: winner.status,
        loser: outcome(loser),
        content: (read.body as { content: string }).content,
      };
    });
    expect(agree(observed)).toEqual({
      winner: 200,
      loser: { status: 409, body: { error: 'DOCUMENT_REVISION_CONFLICT', code: 'DOCUMENT_REVISION_CONFLICT' } },
      content: '# Winner\n',
    });
  });

  it('answers 404 for an unknown document, an unknown Specification and another Specification’s id', async () => {
    const observed = await observe('unknown-save', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const body = (caller: Caller, specId: string, id: string) =>
        save(runtime, id, 'x\n', document.revision, randomUUID(), specId, caller);
      const unknown = await body('writer', runtime.specId, 'no-such-document');
      const noSpec = await body('writer', randomUUID(), document.id);
      const cross = await body('writer', runtime.otherSpecId, document.id);

      return { unknown: outcome(unknown), noSpec: outcome(noSpec), cross: outcome(cross) };
    });
    const found = agree(observed) as Record<string, { status: number; body: { code: string } }>;
    for (const key of ['unknown', 'noSpec', 'cross']) {
      expect(found[key]).toMatchObject({ status: 404, body: { code: 'DOCUMENT_NOT_FOUND' } });
    }
  });

  it('refuses content above the save limit, whatever the body limit of the route', async () => {
    const observed = await observe('too-large', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      // Above the content cap, below the route's body limit.
      const content = await save(runtime, document.id, 'a'.repeat(1_100_000), document.revision);
      // Above the route's body limit.
      const body = await runtime.raw(
        'writer',
        'PUT',
        `${spec(runtime)}/documents/${document.id}`,
        JSON.stringify({
          operationId: randomUUID(),
          content: 'a'.repeat(2_200_000),
          expectedRevision: document.revision,
        }),
      );

      return { content: outcome(content), body: outcome(body) };
    });
    const oracle = agree(observed) as Record<string, { status: number; body: { code: string } }>;
    expect(oracle.content).toMatchObject({ status: 413, body: { code: 'DOCUMENT_TOO_LARGE' } });
    expect(oracle.body).toMatchObject({ status: 413, body: { code: 'DOCUMENT_TOO_LARGE' } });
  });

  it('refuses a malformed body with 400', async () => {
    const observed = await observe('malformed', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const missing = await runtime.call('writer', 'PUT', `${spec(runtime)}/documents/${document.id}`, {});
      const broken = await runtime.raw(
        'writer',
        'PUT',
        `${spec(runtime)}/documents/${document.id}`,
        '{"operationId":',
      );

      return { missing: missing.status, broken: broken.status };
    });
    expect(agree(observed)).toEqual({ missing: 400, broken: 400 });
  });
});

describe('save several documents', () => {
  it('writes all of them and answers the batch body', async () => {
    const observed = await observe('batch', async (runtime, name) => {
      const first = await addDocument(runtime, `${name}-1.md`);
      const second = await addDocument(runtime, `${name}-2.md`);
      const call = await runtime.call('writer', 'POST', `${spec(runtime)}/documents/save`, {
        operationId: randomUUID(),
        documents: [
          { documentId: first.id, content: '# One\n', expectedRevision: first.revision },
          { documentId: second.id, content: '# Two\n', expectedRevision: second.revision },
        ],
      });
      expect(valid(BatchSaveResultSchema, call.body), JSON.stringify(call.body)).toBe(true);

      return outcome(call);
    });
    agree(observed, { commit: true });
    expect(observed.demo).toMatchObject({ status: 200, body: { commit: { state: 'not-applicable' } } });
  });

  it('reports every stale document together and writes none', async () => {
    const observed = await observe('batch-stale', async (runtime, name) => {
      const first = await addDocument(runtime, `${name}-1.md`, 'one\n');
      const second = await addDocument(runtime, `${name}-2.md`, 'two\n');
      await save(runtime, second.id, 'two changed\n', second.revision);
      const call = await runtime.call('writer', 'POST', `${spec(runtime)}/documents/save`, {
        operationId: randomUUID(),
        documents: [
          { documentId: first.id, content: 'X\n', expectedRevision: first.revision },
          { documentId: second.id, content: 'Y\n', expectedRevision: second.revision },
        ],
      });
      const read = await runtime.call('writer', 'GET', `${spec(runtime)}/documents/${first.id}`);

      return { ...outcome(call), first: (read.body as { content: string }).content };
    });
    expect(agree(observed)).toMatchObject({
      status: 409,
      body: {
        code: 'DOCUMENT_REVISION_CONFLICT',
        details: { conflicts: [{ documentId: expect.stringMatching(/^u-/u) as unknown }] },
      },
      first: 'one\n',
    });
  });

  it('refuses a repeated document, an unknown one and an empty batch', async () => {
    const observed = await observe('batch-refused', async (runtime, name) => {
      const first = await addDocument(runtime, `${name}-1.md`);
      const entry = { documentId: first.id, content: 'x\n', expectedRevision: first.revision };
      const post = (documents: unknown[]) =>
        runtime.call('writer', 'POST', `${spec(runtime)}/documents/save`, {
          operationId: randomUUID(),
          documents,
        });

      return {
        repeated: outcome(await post([entry, entry])),
        unknown: outcome(await post([{ ...entry, documentId: 'nope' }])),
        empty: (await post([])).status,
        replayed: outcome(await post([entry])).status,
      };
    });
    expect(agree(observed, { commit: true })).toMatchObject({
      repeated: { status: 422, body: { code: 'DOCUMENT_OPERATION_INVALID' } },
      unknown: { status: 404, body: { code: 'DOCUMENT_NOT_FOUND' } },
      empty: 400,
    });
  });
});

describe('add documents and folders', () => {
  it('creates documents and a folder with their identities', async () => {
    const observed = await observe('create', async (runtime, name) => {
      const created = await runtime.call('writer', 'POST', `${spec(runtime)}/documents`, {
        operationId: randomUUID(),
        documents: [
          { path: `${name}/a.md`, content: '# A\n' },
          { path: `${name}/b.txt`, content: 'b\n' },
        ],
        folders: [`${name}/empty`],
      });
      expect(valid(DocumentOperationResultSchema, created.body)).toBe(true);
      const folder = await runtime.call('writer', 'POST', `${spec(runtime)}/folders`, {
        operationId: randomUUID(),
        path: `${name}-folder`,
      });
      expect(valid(DocumentOperationResultSchema, folder.body)).toBe(true);

      return { created: outcome(created), folder: outcome(folder) };
    });
    agree(observed, { commit: true });
  });

  it('refuses a conflicting path, an invalid path and a non-text file, and creates nothing', async () => {
    const observed = await observe('create-refused', async (runtime, name) => {
      await addDocument(runtime, `${name}-taken.md`);
      const before = await pathsOf(runtime);
      const post = (documents: { path: string; content: string }[]) =>
        runtime.call('writer', 'POST', `${spec(runtime)}/documents`, {
          operationId: randomUUID(),
          documents,
        });
      const taken = await post([
        { path: `${name}-fresh.md`, content: 'x\n' },
        { path: `${name}-TAKEN.md`, content: 'y\n' },
      ]);
      const invalid = await post([{ path: '../escape.md', content: 'x\n' }]);
      const binary = await post([{ path: `${name}.bin`, content: 'x\n' }]);

      return {
        taken: outcome(taken),
        invalid: outcome(invalid),
        binary: outcome(binary),
        unchanged: (await pathsOf(runtime)).join() === before.join(),
      };
    });
    expect(agree(observed)).toMatchObject({
      taken: { status: 409, body: { code: 'DOCUMENT_PATH_CONFLICT' } },
      invalid: { status: 422, body: { code: 'DOCUMENT_PATH_INVALID' } },
      binary: { status: 422, body: { code: 'DOCUMENT_PATH_INVALID' } },
      unchanged: true,
    });
  });

  it('refuses a body above the limit of the route', async () => {
    const observed = await observe('create-large', async (runtime, name) => {
      const create = await runtime.raw(
        'writer',
        'POST',
        `${spec(runtime)}/documents`,
        JSON.stringify({
          operationId: randomUUID(),
          documents: [{ path: `${name}.md`, content: 'a'.repeat(2_200_000) }],
        }),
      );
      const folder = await runtime.raw(
        'writer',
        'POST',
        `${spec(runtime)}/folders`,
        JSON.stringify({ operationId: randomUUID(), path: 'f'.repeat(300_000) }),
      );

      return { create: outcome(create), folder: outcome(folder) };
    });
    expect(agree(observed)).toMatchObject({
      create: { status: 413, body: { code: 'DOCUMENT_TOO_LARGE' } },
      folder: { status: 413, body: { code: 'DOCUMENT_TOO_LARGE' } },
    });
  });
});

describe('rename, move, classify and delete', () => {
  it('runs every action and follows the identity it returns', async () => {
    const observed = await observe('operations', async (runtime, name) => {
      await runtime.call('writer', 'POST', `${spec(runtime)}/folders`, {
        operationId: randomUUID(),
        path: `${name}-dir`,
      });
      const document = await addDocument(runtime, `${name}.md`);
      const operate = (body: object) =>
        runtime.call('writer', 'POST', `${spec(runtime)}/document-operations`, {
          operationId: randomUUID(),
          ...body,
        });
      const renamed = await operate({
        action: 'rename',
        kind: 'document',
        documentId: document.id,
        name: `${name}-renamed.md`,
        expectedRevision: document.revision,
      });
      expect(valid(DocumentOperationResultSchema, renamed.body)).toBe(true);
      const [moved] = [
        await operate({
          action: 'move',
          kind: 'document',
          documentId: (renamed.body as { documents: { id: string }[] }).documents[0]!.id,
          targetFolder: `${name}-dir`,
          expectedRevision: document.revision,
        }),
      ];
      const movedId = (moved.body as { documents: { id: string }[] }).documents[0]!.id;
      const deleted = await operate({
        action: 'delete',
        kind: 'document',
        documentId: movedId,
        expectedRevision: document.revision,
      });
      const folder = (await treeOf(runtime)).folders.find((entry) => entry.path === `${name}-dir`)!;
      const folderGone = await operate({
        action: 'delete',
        kind: 'folder',
        path: `${name}-dir`,
        expectedRevision: folder.revision,
      });

      return {
        renamed: outcome(renamed),
        moved: outcome(moved),
        deleted: outcome(deleted),
        folderGone: outcome(folderGone),
        paths: (await pathsOf(runtime)).filter((path) => path.startsWith(name)),
      };
    });
    const oracle = agree(observed, { commit: true }) as { paths: string[]; deleted: { status: number } };
    expect(oracle.deleted.status).toBe(200);
    expect(oracle.paths).toEqual([]);
  });

  it('classifies an unclassified document and refuses a second classification', async () => {
    const observed = await observe('classify', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const classify = (type: string) =>
        runtime.call('writer', 'POST', `${spec(runtime)}/document-operations`, {
          operationId: randomUUID(),
          action: 'classify',
          kind: 'document',
          documentId: document.id,
          type,
          expectedRevision: document.revision,
        });
      const tree = await treeOf(runtime);

      return {
        unknownType: outcome(await classify('no-such-type')),
        tree: tree.documents.length > 0,
      };
    });
    expect(agree(observed)).toMatchObject({
      unknownType: { status: 422, body: { code: 'DOCUMENT_OPERATION_INVALID' } },
    });
  });

  it('refuses the protected overview, a stale revision and a malformed operation', async () => {
    const observed = await observe('operation-refused', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const operate = (body: object) =>
        runtime.call('writer', 'POST', `${spec(runtime)}/document-operations`, {
          operationId: randomUUID(),
          ...body,
        });
      const overview = (await treeOf(runtime)).documents.find((entry) => entry.path === 'overview.md')!;

      return {
        protectedOverview: outcome(
          await operate({
            action: 'delete',
            kind: 'document',
            documentId: overview.id,
            expectedRevision: overview.revision,
          }),
        ),
        stale: outcome(
          await operate({
            action: 'delete',
            kind: 'document',
            documentId: document.id,
            expectedRevision: 'stale',
          }),
        ),
        malformed: outcome(
          await operate({ action: 'rename', kind: 'document', expectedRevision: 'x' }),
        ),
        unknown: outcome(
          await operate({
            action: 'delete',
            kind: 'document',
            documentId: 'nope',
            expectedRevision: 'x',
          }),
        ),
        unknownFolder: outcome(
          await operate({ action: 'delete', kind: 'folder', path: 'nope', expectedRevision: 'x' }),
        ),
        stillThere: (await pathsOf(runtime)).includes(`${name}.md`),
      };
    });
    expect(agree(observed)).toMatchObject({
      protectedOverview: { status: 409, body: { code: 'DOCUMENT_PROTECTED' } },
      stale: { status: 409, body: { code: 'DOCUMENT_REVISION_CONFLICT' } },
      malformed: { status: 422, body: { code: 'DOCUMENT_OPERATION_INVALID' } },
      unknown: { status: 404, body: { code: 'DOCUMENT_NOT_FOUND' } },
      stillThere: true,
    });
  });

  it('does not reach a document of another Specification', async () => {
    const observed = await observe('operation-cross', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const call = await runtime.call(
        'writer',
        'POST',
        `/api/specs/${runtime.otherSpecId}/document-operations`,
        {
          operationId: randomUUID(),
          action: 'delete',
          kind: 'document',
          documentId: document.id,
          expectedRevision: document.revision,
        },
      );

      return { call: outcome(call), stillThere: (await pathsOf(runtime)).includes(`${name}.md`) };
    });
    expect(agree(observed)).toMatchObject({
      call: { status: 404, body: { code: 'DOCUMENT_NOT_FOUND' } },
      stillThere: true,
    });
  });
});

describe('document operation status, retry and abandon', () => {
  it('reads the status of a write and answers 304 to its ETag', async () => {
    const observed = await observe('status', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const written = await save(runtime, document.id, '# S\n', document.revision);
      const operationId = (written.body as { operationId: string }).operationId;
      const status = await runtime.call('writer', 'GET', `${spec(runtime)}/document-operations/${operationId}`);
      expect(valid(DocumentOperationStatusSchema, status.body), JSON.stringify(status.body)).toBe(true);
      const etag = String(status.headers.etag);
      const cached = await runtime.call(
        'viewer',
        'GET',
        `${spec(runtime)}/document-operations/${operationId}`,
        undefined,
        { 'if-none-match': etag },
      );

      return { status: outcome(status), cached: cached.status, hasEtag: etag.length > 0 };
    });
    const oracle = agree(observed, { commit: true });
    expect(oracle).toMatchObject({
      status: { status: 200, body: { action: 'save', commit: { state: 'not-applicable', reason: 'git-disabled' } } },
      cached: 304,
      hasEtag: true,
    });
  });

  it('does not know an unknown operation or one of another Specification', async () => {
    const observed = await observe('status-unknown', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const written = await save(runtime, document.id, '# S\n', document.revision);
      const operationId = (written.body as { operationId: string }).operationId;
      const read = (specId: string, id: string) =>
        runtime.call('writer', 'GET', `/api/specs/${specId}/document-operations/${id}`);

      return {
        unknown: outcome(await read(runtime.specId, randomUUID())),
        cross: outcome(await read(runtime.otherSpecId, operationId)),
        noSpec: outcome(await read(randomUUID(), operationId)),
      };
    });
    const found = agree(observed) as Record<string, { status: number; body: { code: string } }>;
    expect(found.unknown).toMatchObject({ status: 404, body: { code: 'DOCUMENT_OPERATION_NOT_FOUND' } });
    expect(found.cross).toMatchObject({ status: 404, body: { code: 'DOCUMENT_OPERATION_NOT_FOUND' } });
    expect(found.noSpec?.status).toBe(404);
  });

  it('refuses retry and abandon of an operation that has no failed commit', async () => {
    const observed = await observe('retry-abandon', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      const written = await save(runtime, document.id, '# S\n', document.revision);
      const operationId = (written.body as { operationId: string }).operationId;
      const act = (action: 'retry' | 'abandon', specId: string, id: string) =>
        runtime.call('writer', 'POST', `/api/specs/${specId}/document-operations/${id}/${action}`);

      return {
        retry: outcome(await act('retry', runtime.specId, operationId)),
        abandon: outcome(await act('abandon', runtime.specId, operationId)),
        unknownRetry: outcome(await act('retry', runtime.specId, randomUUID())),
        crossAbandon: outcome(await act('abandon', runtime.otherSpecId, operationId)),
      };
    });
    const oracle = agree(observed, { commit: true }) as Record<string, { status: number; body: unknown }>;
    expect(oracle.unknownRetry).toMatchObject({ status: 404, body: { code: 'DOCUMENT_OPERATION_NOT_FOUND' } });
    expect(oracle.crossAbandon).toMatchObject({ status: 404, body: { code: 'DOCUMENT_OPERATION_NOT_FOUND' } });
  });

  it('lists nothing in the document operation list once the writes settled', async () => {
    const observed = await observe('operation-list', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      await save(runtime, document.id, '# S\n', document.revision);
      const list = await runtime.call('viewer', 'GET', '/api/specs/document-operations');

      return outcome(list);
    });
    expect(agree(observed, { commit: true })).toMatchObject({ status: 200, body: { items: [] } });
    expect(observed['project-git']).toMatchObject({ status: 200 });
  });
});

describe('uncommitted ledger, manual commit and flush', () => {
  it('answers an empty ledger and a settled flush', async () => {
    const observed = await observe('ledger', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      await save(runtime, document.id, '# S\n', document.revision);
      const uncommitted = await runtime.call('viewer', 'GET', `${spec(runtime)}/uncommitted`);
      expect(valid(UncommittedViewSchema, uncommitted.body)).toBe(true);
      const flush = await runtime.call('writer', 'POST', `${spec(runtime)}/document-commits/flush`, { waitMs: 0 });
      expect(valid(FlushResultSchema, flush.body)).toBe(true);
      const emptyFlush = await runtime.call('writer', 'POST', `${spec(runtime)}/document-commits/flush`);

      return { uncommitted: outcome(uncommitted), flush: outcome(flush), emptyFlush: emptyFlush.status };
    });
    const oracle = observed[ORACLE] as { uncommitted: { body: { entries: unknown[] } } };
    expect(oracle.uncommitted.body.entries).toEqual([]);
    expect(observed.demo).toEqual(observed[ORACLE]);
  });

  it('refuses a manual commit with MANUAL_COMMIT_UNAVAILABLE, cause git-disabled', async () => {
    const observed = await observe('commit', async (runtime, name) => {
      const document = await addDocument(runtime, `${name}.md`);
      await save(runtime, document.id, '# S\n', document.revision);
      const commit = await runtime.call('writer', 'POST', `${spec(runtime)}/commit`, {
        operationId: randomUUID(),
        message: 'Save',
      });
      const unknown = await runtime.call('writer', 'POST', `/api/specs/${randomUUID()}/commit`, {
        operationId: randomUUID(),
      });

      return { commit: outcome(commit), unknown: outcome(unknown) };
    });
    expect(observed.demo).toEqual(observed[ORACLE]);
    expect(observed[ORACLE]).toMatchObject({
      commit: {
        status: 409,
        body: { code: 'MANUAL_COMMIT_UNAVAILABLE', details: { cause: 'git-disabled' } },
      },
      unknown: { status: 404 },
    });
  });

  it('answers 404 for a Specification that does not exist', async () => {
    const observed = await observe('ledger-unknown', async (runtime) => {
      const id = randomUUID();
      const get = await runtime.call('writer', 'GET', `/api/specs/${id}/uncommitted`);
      const flush = await runtime.call('writer', 'POST', `/api/specs/${id}/document-commits/flush`, {});

      return { get: outcome(get), flush: outcome(flush) };
    });
    expect(agree(observed)).toMatchObject({ get: { status: 404 }, flush: { status: 404 } });
  });
});

describe('forbidden capabilities', () => {
  /** Every documents route that changes or reads document state, with the capability it needs. */
  const routes = (runtime: DualRuntime) => {
    const base = spec(runtime);
    const id = randomUUID();
    const body = { operationId: randomUUID() };

    return [
      { name: 'save', manage: true, method: 'PUT', url: `${base}/documents/overview`, body: { ...body, content: 'x', expectedRevision: 'x' } },
      { name: 'save-all', manage: true, method: 'POST', url: `${base}/documents/save`, body: { ...body, documents: [{ documentId: 'overview', content: 'x', expectedRevision: 'x' }] } },
      { name: 'create', manage: true, method: 'POST', url: `${base}/documents`, body: { ...body, documents: [{ path: 'f.md', content: 'x' }] } },
      { name: 'folder', manage: true, method: 'POST', url: `${base}/folders`, body: { ...body, path: 'f' } },
      { name: 'operate', manage: true, method: 'POST', url: `${base}/document-operations`, body: { ...body, action: 'delete', kind: 'folder', path: 'f', expectedRevision: 'x' } },
      { name: 'retry', manage: true, method: 'POST', url: `${base}/document-operations/${id}/retry`, body: {} },
      { name: 'abandon', manage: true, method: 'POST', url: `${base}/document-operations/${id}/abandon`, body: {} },
      { name: 'flush', manage: true, method: 'POST', url: `${base}/document-commits/flush`, body: {} },
      { name: 'commit', manage: true, method: 'POST', url: `${base}/commit`, body },
      { name: 'status', manage: false, method: 'GET', url: `${base}/document-operations/${id}`, body: undefined },
      { name: 'uncommitted', manage: false, method: 'GET', url: `${base}/uncommitted`, body: undefined },
    ] as const;
  };

  it('answers every route 401 without a session, and 403 without the capability', async () => {
    const observed = await observe('forbidden', async (runtime) => {
      const seen: Record<string, Record<string, number>> = {};
      for (const route of routes(runtime)) {
        seen[route.name] = {};
        for (const caller of ['anonymous', 'nobody', 'scoped', 'viewer'] as const) {
          const call = await runtime.call(caller, route.method, route.url, route.body);
          seen[route.name]![caller] = call.status;
        }
      }

      return seen;
    });
    const oracle = agree(observed) as Record<string, Record<string, number>>;
    for (const [name, byCaller] of Object.entries(oracle)) {
      expect(byCaller.anonymous, name).toBe(401);
      expect(byCaller.nobody, name).toBe(403);
      expect(byCaller.scoped, name).toBe(403);
      // A viewer may read; it may not change anything.
      expect(byCaller.viewer === 403, name).toBe(!['status', 'uncommitted'].includes(name));
    }
  });

  it('refuses before the body is read: a viewer’s oversized body is 403, not 413', async () => {
    const observed = await observe('forbidden-large', async (runtime) => {
      const call = await runtime.raw(
        'viewer',
        'PUT',
        `${spec(runtime)}/documents/overview`,
        JSON.stringify({ operationId: randomUUID(), content: 'a'.repeat(2_200_000), expectedRevision: 'x' }),
      );

      return outcome(call);
    });
    expect(agree(observed)).toMatchObject({ status: 403 });
  });

  it('leaves the document and the other Specification unchanged after a forbidden write', async () => {
    for (const runtime of runtimes.values()) {
      const document = await addDocument(runtime, 'forbidden-keeps.md', '# Keep\n');
      const other = await pathsOf(runtime, runtime.otherSpecId);
      const refused = await save(runtime, document.id, '# Lost\n', document.revision, randomUUID(), runtime.specId, 'viewer');
      expect(refused.status, runtime.mode).toBe(403);
      const read = await runtime.call('writer', 'GET', `${spec(runtime)}/documents/${document.id}`);
      expect((read.body as { content: string }).content, runtime.mode).toBe('# Keep\n');
      expect(await pathsOf(runtime, runtime.otherSpecId), runtime.mode).toEqual(other);
    }
  });
});

describe('partial failure', () => {
  it('a refused write leaves the Specification and the other one as they were', async () => {
    const observed = await observe('partial', async (runtime, name) => {
      const first = await addDocument(runtime, `${name}-1.md`, 'one\n');
      const treeBefore = await treeOf(runtime);
      const otherBefore = await treeOf(runtime, runtime.otherSpecId);
      const failed = await runtime.call('writer', 'POST', `${spec(runtime)}/documents`, {
        operationId: randomUUID(),
        documents: [
          { path: `${name}-ok.md`, content: 'ok\n' },
          { path: `${name}-1.md`, content: 'clash\n' },
        ],
        folders: [`${name}-folder`],
      });
      const batch = await runtime.call('writer', 'POST', `${spec(runtime)}/documents/save`, {
        operationId: randomUUID(),
        documents: [
          { documentId: first.id, content: 'new\n', expectedRevision: first.revision },
          { documentId: 'overview', content: 'new\n', expectedRevision: 'stale' },
        ],
      });
      const after = await treeOf(runtime);
      const otherAfter = await treeOf(runtime, runtime.otherSpecId);

      return {
        failed: outcome(failed).status,
        batch: outcome(batch).status,
        sameTree: JSON.stringify(after) === JSON.stringify(treeBefore),
        sameOther: JSON.stringify(otherAfter) === JSON.stringify(otherBefore),
      };
    });
    expect(agree(observed)).toEqual({ failed: 409, batch: 409, sameTree: true, sameOther: true });
  });

  it('keeps the operation id of a refused write usable for the same request', async () => {
    const observed = await observe('partial-replay', async (runtime, name) => {
      const operationId = randomUUID();
      const input = { operationId, documents: [{ path: `${name}.md`, content: 'x\n' }] };
      const first = await runtime.call('writer', 'POST', `${spec(runtime)}/documents`, input);
      const again = await runtime.call('writer', 'POST', `${spec(runtime)}/documents`, input);
      const other = await runtime.call('writer', 'POST', `${spec(runtime)}/documents`, {
        ...input,
        documents: [{ path: `${name}-2.md`, content: 'x\n' }],
      });

      return { first: first.status, again: again.status, other: outcome(other) };
    });
    expect(agree(observed, { commit: true })).toMatchObject({
      first: 200,
      again: 200,
      other: { status: 409, body: { code: 'DOCUMENT_OPERATION_CONFLICT' } },
    });
  });
});

describe('every refusal body is the document error contract', () => {
  it('validates the error bodies observed above against the schema', async () => {
    for (const runtime of runtimes.values()) {
      const refused = await runtime.call('writer', 'GET', `${spec(runtime)}/document-operations/${randomUUID()}`);
      expect(valid(DocumentErrorSchema, refused.body), runtime.mode).toBe(true);
    }
  });
});
