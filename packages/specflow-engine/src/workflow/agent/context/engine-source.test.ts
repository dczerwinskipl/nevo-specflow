import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FINDINGS_PER_FINISH_MAX_BYTES } from '@nevo/specflow-contracts/documents';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { SpecFlowEngine } from '../../../application';
import type { ResolvedProjectHome } from '../../../project/home/home';
import { settledJournalPath } from '../../../specs/durable/journal-store';
import { AGENT_ATTEMPT_JOURNAL_KIND, type AgentAttemptJournal } from '../journal/model';
import { filesystemAgentAttemptJournal } from '../journal/store';
import { SUSPENSION_TAKEN_OVER_CODE } from '../suspension/held';
import { engineAgentContextSource } from './engine-source';
import { commitStaged, git } from '../../../../test/support/git-project';

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const AT = '2026-12-23T10:00:00.000Z';
const actor = {
  class: 'agent',
  details: { archetype: 'reviewer', provider: 'claude', sessionId: 'session-a' },
} as const;

let context: ResolvedProjectHome;
let stateRoot: string;

beforeEach(async () => {
  stateRoot = await realpath(await mkdtemp(join(tmpdir(), 'specflow-journal-')));
  context = { project: { stateRoot } } as unknown as ResolvedProjectHome;
});
afterEach(() => rm(stateRoot, { recursive: true, force: true }));

/** The settled journal of a taken-over attempt whose refused finish holds as many findings as fit. */
async function settledJournal(): Promise<number> {
  const entry = { id: 'F1', verified: 'x' };
  const size = JSON.stringify(entry).length + 1;
  const findings = Array.from(
    { length: Math.floor((FINDINGS_PER_FINISH_MAX_BYTES - 1) / size) },
    () => entry,
  );
  const journal: AgentAttemptJournal = {
    version: 1,
    operationId: ATTEMPT_ID,
    subject: { kind: 'specification', specId: '5d4a0e96-ae87-4a99-9b7c-5fbec16dc005' },
    step: 'review',
    attempt: 1,
    actor,
    workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
    turns: [{ invocationId: INVOCATION, turnId: 'turn-1', boundAt: AT, finalizedAt: AT }],
    proposal: {
      requestDigest: 'a'.repeat(64),
      invocationId: INVOCATION,
      actor,
      input: { result: 'blocked', feedback: 'Undecided.', findings },
      transition: 'blocked',
      submittedAt: AT,
      state: 'refused',
      refusal: { code: SUSPENSION_TAKEN_OVER_CODE, message: 'Taken over.' },
    },
    takeOver: {
      actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
      at: AT,
      attempt: 2,
    },
  };
  const store = filesystemAgentAttemptJournal(context);
  await store.publish(journal);
  await store.settle(ATTEMPT_ID);

  return findings.length;
}

const source = () => engineAgentContextSource({ context } as SpecFlowEngine);

it('reads back the journal of a finish with as many findings as one finish carries', async () => {
  const count = await settledJournal();
  expect(count).toBeGreaterThan(19_000);

  const refused = (await source().refusedFindings!('spec', [ATTEMPT_ID])).get(ATTEMPT_ID);
  expect(refused?.refused).toBe('attempt-ended');
  expect(refused?.findings).toHaveLength(count);
});

it('tells nothing of an attempt whose journal is missing or unreadable, and refuses nothing', async () => {
  expect(await source().refusedFindings!('spec', [ATTEMPT_ID])).toEqual(new Map());

  await settledJournal();
  await writeFile(
    settledJournalPath(context, AGENT_ATTEMPT_JOURNAL_KIND, ATTEMPT_ID),
    '{"version":1}',
  );
  expect(await source().refusedFindings!('spec', [ATTEMPT_ID])).toEqual(new Map());
  expect(await source().interruptions!('spec', [ATTEMPT_ID])).toEqual(new Map());
});

it('confirms no instructions with Git off or unusable, and refuses nothing', async () => {
  const home = join(stateRoot, 'home');
  const config = join(home, '.nevo', 'config.yaml');
  await mkdir(join(home, '.nevo', 'definitions', 'agent-archetype'), { recursive: true });
  await writeFile(
    join(home, '.nevo', 'definitions', 'agent-archetype', 'writer.yaml'),
    'instructions: Ask first.\n',
  );
  git(home, 'init', '-q');
  git(home, 'add', '-A');
  commitStaged(home, 'definitions');
  context = {
    project: {
      stateRoot,
      homeRoot: home,
      projectConfigPath: config,
      localConfigPath: join(home, '.nevo', 'local.yaml'),
    },
  } as unknown as ResolvedProjectHome;
  const read = () => source().committedInstructions('writer');

  await writeFile(config, 'runtime: {}\ngit:\n  enabled: true\n');
  expect(await read()).toBe('Ask first.');
  await writeFile(config, 'runtime: {}\ngit:\n  enabled: false\n');
  expect(await read()).toBeUndefined();
  await rm(config);
  expect(await read()).toBeUndefined();
  expect(await source().committedText('not-a-specification', 'a.md')).toBeUndefined();
});
