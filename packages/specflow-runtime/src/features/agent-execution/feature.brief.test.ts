import { createHash } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { deriveAgentScope, type SpecFlowEngine } from '@nevo/specflow-engine';

const attemptScope: { value: unknown } = vi.hoisted(() => ({ value: undefined }));
vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  openAgentAttempts: () => ({}),
  agentAttemptScope: () => attemptScope.value,
  admitAgentTurn: () => Promise.resolve(),
}));

import type { InvocationCapabilityBinding } from '../sessions';
import { createAgentExecutionFeature } from './feature';

const binding: InvocationCapabilityBinding = {
  invocationId: 'inv-1',
  sessionId: 'ses-1',
  turnId: 'turn-1',
  specId: 'S1',
  workspace: 'C:/work',
  provider: 'claude',
};
const document = {
  id: 'overview',
  type: 'overview',
  title: 'Overview',
  path: 'specs/active/s/overview.md',
  revision: 'r1',
  templateOnly: false,
};
const types = [{ id: 'overview', title: 'Overview', useWhen: 'Always', instructions: '' }];

let closing: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closing?.();
  closing = undefined;
});

function feature(sessionContext: () => Promise<unknown>) {
  const created = createAgentExecutionFeature({
    engine: {} as SpecFlowEngine,
    sessionContext: sessionContext as never,
  });
  closing = () => created.close();

  return created;
}

describe('ad-hoc brief at mint', () => {
  it('returns the brief of the home Specification, with its digest', async () => {
    const grant = await feature(() =>
      Promise.resolve({ documents: [document], documentTypes: types }),
    ).capabilities.mint(binding);

    expect(grant.brief?.text).toContain('Specification S1');
    expect(grant.brief?.text).toContain('specs/active/s/overview.md');
    expect(grant.brief?.sha256).toBe(
      createHash('sha256')
        .update(grant.brief?.text ?? '')
        .digest('hex'),
    );
    const capability = Object.values(grant.environment).at(-1) ?? '';
    expect(grant.brief?.text).not.toContain(capability);
    await grant.revoke();
  });

  it('redacts a capability value that reached the brief', async () => {
    const options = {
      engine: {} as SpecFlowEngine,
      random: (size: number) => Buffer.alloc(size, 7),
    };
    const probe = createAgentExecutionFeature(options);
    const probed = await probe.capabilities.mint(binding);
    const value = Object.values(probed.environment).at(-1) ?? '';
    await probed.revoke();
    await probe.close();
    expect(value).not.toBe('');

    const created = createAgentExecutionFeature({
      ...options,
      sessionContext: (() =>
        Promise.resolve({
          documents: [{ ...document, title: `leaks ${value}` }],
          documentTypes: types,
        })),
    });
    closing = () => created.close();
    const grant = await created.capabilities.mint(binding);

    expect(grant.brief?.text).toContain('leaks ');
    expect(grant.brief?.text).not.toContain(value);
    await grant.revoke();
  });

  it('renders the brief without the list, and says so, when the documents read fails', async () => {
    const grant = await feature(() => Promise.reject(new Error('unreadable'))).capabilities.mint(
      binding,
    );

    expect(grant.brief?.text).toContain('The document list could not be read');
    expect(grant.brief?.text).not.toContain('<untrusted source="documents">');
    await grant.revoke();
  });

  it('fails the mint when rendering fails, so the Turn is not dispatched', async () => {
    const created = feature(() => Promise.resolve({ documents: [], documentTypes: [] }));

    // The budgeted sections cannot reach 16 KiB; an id the operations repeat unbounded can.
    await expect(
      created.capabilities.mint({ ...binding, specId: 'S'.repeat(20_000) }),
    ).rejects.toThrow(/over its budget/);
  });

  it('gives an attempt Turn no brief', async () => {
    attemptScope.value = {
      scope: deriveAgentScope({
        kind: 'attempt',
        specId: 'S1',
        attemptId: 'a1',
        step: 'draft',
        attempt: 1,
        producesTasks: false,
      }),
      journal: {
        turns: [{ invocationId: 'inv-1' }],
        subject: { kind: 'specification', specId: 'S1' },
        actor: { class: 'agent', details: { sessionId: 'ses-1' } },
        workspaceId: 'w',
        step: 'draft',
        attempt: 1,
      },
    };
    const sessionContext = vi.fn(() => Promise.resolve({ documents: [], documentTypes: [] }));
    const grant = await feature(sessionContext).capabilities.mint({
      ...binding,
      attemptId: 'a1',
    });

    expect(grant.brief).toBeUndefined();
    expect(sessionContext).not.toHaveBeenCalled();
    await grant.revoke();
  });
});
