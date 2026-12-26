import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ArtifactLimits,
  artifactReference,
  sessionValidators,
  type ArtifactVersion,
  type SessionChange,
} from '@nevo/specflow-contracts/sessions';
import { openSessionStore, type SessionStore } from './store';
import type {
  ArtifactPublication,
  DriverFact,
  ListedArtifact,
  StartAdmission,
  StoredArtifactVersion,
} from './protocol';

let store: SessionStore;
let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nevo-session-artifacts-'));
  store = await openSessionStore({ directory, projectId: 'project' });
});
afterEach(async () => {
  await store.close();
  await rm(directory, { recursive: true, force: true });
});

/** A Session, of a Specification or free, with a running Turn. */
async function open(specId?: string) {
  const { sessionId } = await store.call<{ sessionId: string }>({
    op: 'create',
    actor: 'user',
    input: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only', title: 'Mine' },
    ...(specId ? { association: { specId, taskIds: [], origin: 'user' as const } } : {}),
  });
  const turn = await store.call<StartAdmission>({
    op: 'start',
    actor: 'user',
    sessionId,
    input: { requestId: randomUUID(), message: 'Hello' },
  });
  let driverSeq = 0;
  const emit = (fact: DriverFact) =>
    store.call({ op: 'fact', sessionId, ...turn, driverSeq: ++driverSeq, fact });

  return {
    sessionId,
    turn,
    publish: (
      publication: Partial<ArtifactPublication>,
      content: string,
      { invocationId, styles }: { invocationId?: string; styles?: string } = {},
    ) =>
      store.call<ArtifactVersion>({
        op: 'publish-artifact',
        sessionId,
        turnId: turn.turnId,
        invocationId: invocationId ?? turn.invocationId,
        publication: { type: 'mermaid', ...publication },
        content: {
          digest: digest(content),
          bytes: content.length,
          mediaType: publication.type === 'markdown' ? 'text/markdown' : 'text/vnd.mermaid',
          ...(styles !== undefined ? { stylesDigest: digest(styles) } : {}),
        },
      }),
    list: (reader: 'agent' | 'person') =>
      store.call<ListedArtifact[]>({ op: 'artifacts', sessionId, reader }),
    read: (reader: 'agent' | 'person', artifactId: string, version?: number) =>
      store.call<StoredArtifactVersion>({
        op: 'artifact',
        sessionId,
        reader,
        artifactId,
        ...(version ? { version } : {}),
      }),
    answer: (text: string) => emit({ kind: 'text', key: 'answer', channel: 'answer', text }),
    note: async (text: string) => {
      await emit({ kind: 'work-open', key: 'note', workKind: 'commentary', title: 'Note' });
      await emit({ kind: 'text', key: 'note', channel: 'commentary', text });
    },
    /** The changes of the `artifacts` events of the Session. */
    announced: async () => {
      const all: SessionChange[] = [];
      for (;;) {
        // A replay answers a few events at a time.
        const { events } = await store.call<{ events: SessionChange[] }>({
          op: 'events',
          sessionId,
          after: all.at(-1)?.eventSeq ?? 0,
        });
        if (events.length === 0) {
          break;
        }

        all.push(...events);
      }

      expect(all.every(sessionValidators.event)).toBe(true);

      return all.filter((event) => event.kind === 'artifacts').map((event) => event.changes);
    },
    end: () => emit({ kind: 'outcome', outcome: 'completed' }),
    remove: () => store.call({ op: 'delete', sessionId }),
  };
}

const digest = (content: string) => createHash('sha256').update(content).digest('hex');
const refused = { code: 'SESSION_INPUT_INVALID' };
const missing = {
  code: 'SESSION_RESOURCE_NOT_FOUND',
  message: 'There is no such artifact in this Session.',
};

describe('session artifacts store', () => {
  it('keeps every version, and publishes the same content only once', async () => {
    const session = await open();
    const first = await session.publish({ title: 'Flow' }, 'one');
    expect(first).toMatchObject({ title: 'Flow', type: 'mermaid', version: 1, bytes: 3 });
    const { artifactId } = first;

    // Two publications at once get two versions, and a repeated one gets its own version back.
    const both = await Promise.all([
      session.publish({ artifactId }, 'two'),
      session.publish({ artifactId, title: ' flow ' }, 'three'),
    ]);
    expect(both.map((entry) => entry.version)).toEqual([2, 3]);
    expect(await session.publish({ artifactId }, 'three')).toEqual(both[1]);
    expect(await session.publish({ title: 'Flow' }, 'three')).toEqual(both[1]);

    expect(await session.read('person', artifactId, 1)).toMatchObject({
      artifact: first,
      sourceSessionId: session.sessionId,
      digest: digest('one'),
      versions: [{ version: 3 }, { version: 2 }, { version: 1 }],
    });
    await expect(session.read('person', artifactId, 4)).rejects.toMatchObject(missing);
    expect(await session.list('person')).toEqual([
      {
        ...both[1],
        sourceSessionId: session.sessionId,
        sessions: [{ projectId: 'project', sessionId: session.sessionId, title: 'Mine' }],
      },
    ]);
  });

  it('keeps the styles of the version before until another file is given', async () => {
    const session = await open();
    const type = 'html';
    const first = await session.publish({ type, title: 'Form' }, 'one', { styles: 'red' });
    const { artifactId } = first;
    const stylesOf = async (version: number) =>
      (await session.read('agent', artifactId, version)).stylesDigest;

    expect(await session.publish({ type, artifactId }, 'one')).toEqual(first);
    await session.publish({ type, artifactId }, 'two');
    expect(await stylesOf(2)).toBe(digest('red'));
    // The same content with another file is another version.
    const third = await session.publish({ type, artifactId }, 'two', { styles: 'blue' });
    expect([third.version, await stylesOf(3)]).toEqual([3, digest('blue')]);
    // The sweep keeps the files of styles too.
    expect((await store.call<string[]>({ op: 'artifact-digests' })).sort()).toEqual(
      ['one', 'two', 'red', 'blue'].map(digest).sort(),
    );
  });

  it('announces what changes the list of a Session, in that Session, and nothing else', async () => {
    const source = await open('spec-a');
    const reader = await open('spec-a');
    const { artifactId, ...first } = await source.publish({ title: 'Flow' }, 'one');
    await source.publish({ title: 'Flow' }, 'one');
    await source.publish({ artifactId }, 'two');
    await reader.answer(artifactReference({ artifactId, ...first }));
    await reader.answer(artifactReference({ artifactId, ...first }));

    expect(await source.announced()).toEqual([{ artifactId }, { artifactId }]);
    expect(await reader.announced()).toEqual([{ artifactId }]);
  });

  it('refuses a name that is used, and a new name or type for an artifact', async () => {
    const session = await open('spec-a');
    const { artifactId } = await session.publish({ title: 'Flow' }, 'one');

    // The refusal says which artifact has the name, also in another Session of the Specification.
    for (const other of [session, await open('spec-a')]) {
      await expect(other.publish({ title: ' FLOW' }, 'two')).rejects.toMatchObject({
        ...refused,
        message: expect.stringContaining(artifactId) as string,
      });
    }

    await expect(session.publish({}, 'two')).rejects.toMatchObject(refused);
    await expect(session.publish({ artifactId, title: 'New' }, 'two')).rejects.toMatchObject(
      refused,
    );
    await expect(session.publish({ artifactId, type: 'markdown' }, 'two')).rejects.toMatchObject(
      refused,
    );
    expect(await (await open()).publish({ title: 'Flow' }, 'two')).toMatchObject({ version: 1 });
  });

  it('publishes only for the running Turn, up to its limit', async () => {
    const session = await open();
    await expect(
      session.publish({ title: 'Flow' }, 'one', { invocationId: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'TURN_CONFLICT',
    });
    const { artifactId } = await session.publish({ title: 'Flow' }, '1');
    for (let n = 2; n <= ArtifactLimits.publicationsPerTurn; n++) {
      await session.publish({ artifactId }, String(n));
    }

    await expect(session.publish({ artifactId }, 'more')).rejects.toMatchObject({
      code: 'SESSION_PAYLOAD_TOO_LARGE',
    });
    await session.end();
    await expect(session.publish({ title: 'Late' }, 'late')).rejects.toMatchObject({
      code: 'TURN_CONFLICT',
    });
  });

  it('shows a person what the Session refers to, and an agent also its Specification', async () => {
    const source = await open('spec-a');
    const reader = await open('spec-a');
    const outsider = await open('spec-b');
    const artifact = await source.publish({ title: 'Flow' }, 'one');
    const { artifactId } = artifact;

    expect(await reader.list('agent')).toMatchObject([{ artifactId }]);
    expect(await reader.list('person')).toEqual([]);
    await expect(reader.read('person', artifactId)).rejects.toMatchObject(missing);

    // Only an answer shows an artifact, and only a version that exists.
    const reference = artifactReference(artifact);
    await reader.note(reference);
    await reader.answer(artifactReference({ ...artifact, version: 99 }) + '\n');
    expect(await reader.list('person')).toEqual([]);

    // The address is found although it arrives in two pieces; the person then sees the artifact.
    const split = reference.indexOf('artifact:') + 20;
    await reader.answer(`Here it is:\n\n${reference.slice(0, split)}`);
    expect(await reader.list('person')).toEqual([]);
    await reader.answer(reference.slice(split));
    expect(await reader.list('person')).toMatchObject([
      { artifactId, sourceSessionId: source.sessionId },
    ]);
    expect(await reader.read('person', artifactId)).toMatchObject({ artifact });

    // An address grants nothing to a Session of another Specification, whoever asks.
    await outsider.answer(reference);
    for (const role of ['agent', 'person'] as const) {
      expect(await outsider.list(role)).toEqual([]);
      await expect(outsider.read(role, artifactId)).rejects.toMatchObject(missing);
      await expect(outsider.read(role, randomUUID())).rejects.toMatchObject(missing);
    }

    await expect(outsider.publish({ artifactId }, 'two')).rejects.toMatchObject(missing);

    // Each version names the Session that published it, not the one that asks or the first one.
    await reader.publish({ artifactId }, 'two');
    expect(await source.read('agent', artifactId, 1)).toMatchObject({
      sourceSessionId: source.sessionId,
    });
    expect(await source.read('agent', artifactId, 2)).toMatchObject({
      sourceSessionId: reader.sessionId,
    });
  });

  it('keeps an artifact until the last Session that refers to it is deleted', async () => {
    const source = await open('spec-a');
    const reader = await open('spec-a');
    const shared = await source.publish({ title: 'Shared' }, 'shared');
    await source.publish({ title: 'Own' }, 'own');
    await reader.answer(artifactReference(shared));
    await source.end();
    await reader.end();

    await source.remove();
    expect(await store.call({ op: 'artifact-digests' })).toEqual([digest('shared')]);
    expect(await reader.list('person')).toMatchObject([
      { artifactId: shared.artifactId, sessions: [{ sessionId: reader.sessionId }] },
    ]);

    await reader.remove();
    expect(await store.call({ op: 'artifact-digests' })).toEqual([]);
  });
});
